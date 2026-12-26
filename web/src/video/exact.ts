// Decodes, processes and encodes every frame with the WebCodecs API. The Mediabunny
// library reads and writes the video files. Every frame keeps its original time, no
// matter how long its processing takes.

import {
  BlobSource,
  Conversion,
  Input,
  MATROSKA,
  MP4,
  Mp4OutputFormat,
  NullTarget,
  Output,
  QTFF,
  QUALITY_VERY_HIGH,
  WEBM,
  WebMOutputFormat,
  type ConversionVideoOptions,
} from "mediabunny";
import type { Settings } from "../settings";
import { FrameProcessor, outputSize } from "./frames";
import { createStore } from "./storage";
import type { JobOptions, SavedVideo, VideoJob, VideoPlan } from "./types";

type Extension = VideoPlan["extension"];

/** Reads the file in small pieces, never as a whole. */
export function openVideo(blob: Blob) {
  return new Input({ source: new BlobSource(blob), formats: [MP4, QTFF, WEBM, MATROSKA] });
}

export function outputFormat(extension: Extension) {
  return extension === "mp4" ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat();
}

function prepare(
  input: Input,
  output: Output,
  { width, height, extension }: Pick<VideoPlan, "width" | "height" | "extension">,
  process: ConversionVideoOptions["process"],
) {
  return Conversion.init({
    input,
    output,
    tracks: "primary",
    video: {
      width,
      height,
      fit: "fill",
      // MP4 players everywhere know H.264. WebM uses what the browser can encode.
      codec: extension === "mp4" ? "avc" : undefined,
      // Lower values blur the faint shapes that fog removal brings back.
      bitrate: QUALITY_VERY_HIGH,
      // Turns the pixels of a rotated phone video instead of only marking it as rotated.
      allowTransformationMetadata: false,
      process,
    },
    // Lets FogFi decide when the file is finished, so that Stop can keep a valid part.
    composable: true,
    showWarnings: false,
  });
}

/** Returns null if this browser cannot process the file frame by frame. */
export async function planExact(file: File, settings: Settings): Promise<VideoPlan | null> {
  if (typeof VideoDecoder === "undefined" || typeof VideoEncoder === "undefined") return null;
  const input = openVideo(file);
  try {
    if (!(await input.canRead())) return null;
    const track = await input.getPrimaryVideoTrack();
    if (!track) return null;
    const audio = await input.getPrimaryAudioTrack();
    const audioCodec = await audio?.getCodec();
    const size = outputSize(
      await track.getDisplayWidth(),
      await track.getDisplayHeight(),
      settings.frameSize,
    );
    const duration = (await input.computeDuration([track])) - (await track.getFirstTimestamp());

    // These sounds belong in WebM files. Keeping the type avoids encoding them again.
    const webmFirst =
      (await input.getFormat()) === WEBM || audioCodec === "opus" || audioCodec === "vorbis";
    let silent: VideoPlan | null = null;
    for (const extension of (webmFirst ? ["webm", "mp4"] : ["mp4", "webm"]) as Extension[]) {
      const output = new Output({ format: outputFormat(extension), target: new NullTarget() });
      const { utilizedTracks } = await prepare(input, output, { ...size, extension }, (s) => s);
      if (!utilizedTracks.includes(track)) continue;
      const plan = { method: "exact", ...size, duration, extension } as const;
      if (!audio) return { ...plan, sound: "none" };
      if (utilizedTracks.includes(audio)) return { ...plan, sound: "kept" };
      silent ??= { ...plan, sound: "lost" };
    }
    return silent;
  } finally {
    input.dispose();
  }
}

export function processExactly(options: JobOptions, settings: Settings): VideoJob {
  const { file, plan, onProgress, enhanced } = options;
  const frames = new FrameProcessor(options, settings);
  let ending: "stop" | "cancel" | null = null;
  let pauser = new AbortController();
  let wake = () => {};
  let conversion: Conversion | null = null;
  const isDone = () => conversion?.state === "done";

  async function run(): Promise<SavedVideo | null> {
    const store = await createStore();
    const input = openVideo(file);
    const output = new Output({ format: outputFormat(plan.extension), target: store.target });
    let saved: SavedVideo | null = null;
    try {
      // Mediabunny waits for this function and for the encoder before it decodes
      // more, so only a few frames are in memory at any time.
      conversion = await prepare(input, output, plan, async (sample) => {
        await frames.process((context) => sample.draw(context, 0, 0));
        onProgress({
          time: sample.timestamp + sample.duration,
          frames: frames.frames,
          elapsed: frames.elapsed,
        });
        return enhanced;
      });
      if (!ending) await output.start();
      while (!ending && !isDone()) {
        // Returns at the end of the video, or after the current frame when paused.
        await conversion.execute({ pauseSignal: pauser.signal });
        if (pauser.signal.aborted && !ending && !isDone()) {
          await new Promise<void>((resolve) => (wake = resolve));
        }
      }
      if (ending === "cancel" || frames.frames === 0) return null;
      const complete = isDone();
      await output.finalize();
      const result = await store.save(plan.extension, complete);
      // Cancel can come while the file is being finished.
      if ((ending as string | null) !== "cancel") saved = result;
      return saved;
    } catch (error) {
      if (ending === "cancel") return null;
      throw error;
    } finally {
      frames.dispose();
      if (conversion?.state === "idle") await conversion.cancel();
      if (output.state === "pending" || output.state === "started") await output.cancel();
      input.dispose();
      if (!saved) store.discard();
    }
  }

  return {
    result: run(),
    pause() {
      frames.setActive(false);
      pauser.abort();
    },
    resume() {
      frames.setActive(true);
      pauser = new AbortController();
      wake();
    },
    stop() {
      ending ??= "stop";
      pauser.abort();
      wake();
    },
    cancel() {
      ending = "cancel";
      frames.dispose();
      if (conversion?.state === "executing") void conversion.cancel();
      pauser.abort();
      wake();
    },
  };
}
