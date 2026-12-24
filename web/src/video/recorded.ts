// For browsers without the WebCodecs API. MediaRecorder always records in real time,
// so the video has to play at normal speed. Frames that arrive while the engine is
// busy are skipped: the result is less smooth but has the right length.

import { Conversion, Output } from "mediabunny";
import type { Settings } from "../settings";
import { openVideo, outputFormat } from "./exact";
import { FrameProcessor, outputSize } from "./frames";
import { createStore } from "./storage";
import { VideoError, type JobOptions, type SavedVideo, type VideoJob, type VideoPlan } from "./types";

const LOAD_TIMEOUT = 15_000; // milliseconds

const RECORDER_TYPES = [
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
  "video/mp4",
];

function recorderType() {
  if (typeof MediaRecorder === "undefined") return undefined;
  if (!("captureStream" in HTMLCanvasElement.prototype)) return undefined;
  return RECORDER_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
}

const sleep = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

/** Opens the video in an element that is not part of the page. */
async function loadVideo(url: string) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  await new Promise<void>((resolve, reject) => {
    const fail = () =>
      reject(
        new VideoError(
          "This browser cannot open the video. The file may be damaged or use a format that is not supported. Try an MP4 (H.264) or WebM file, or another browser.",
        ),
      );
    video.onloadeddata = () => resolve();
    video.onerror = fail;
    // Some browsers report neither, and the user would wait forever.
    setTimeout(fail, LOAD_TIMEOUT);
    video.src = url;
  });
  return video;
}

function closeVideo(video: HTMLVideoElement) {
  video.onerror = null;
  video.pause();
  video.removeAttribute("src");
  video.load(); // frees the decoder
}

export async function planRecorded(file: File, settings: Settings): Promise<VideoPlan> {
  const url = URL.createObjectURL(file);
  try {
    const video = await loadVideo(url);
    const { videoWidth, videoHeight, duration } = video;
    closeVideo(video);
    if (!videoWidth || !videoHeight) {
      throw new VideoError("This file has no picture, only sound. Choose a video file.");
    }
    const type = recorderType();
    if (!type) {
      throw new VideoError(
        "This browser can play the video but cannot save a new one. Try a current version of Chrome, Edge, Firefox or Safari.",
      );
    }
    return {
      method: "recorded",
      ...outputSize(videoWidth, videoHeight, settings.frameSize),
      duration: Number.isFinite(duration) ? duration : await readDuration(file),
      sound: "lost",
      extension: type.startsWith("video/mp4") ? "mp4" : "webm",
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Files made by MediaRecorder say that they last forever. This measures them. */
async function readDuration(file: File) {
  const input = openVideo(file);
  try {
    return await input.computeDuration();
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}

export function processByRecording(options: JobOptions, settings: Settings): VideoJob {
  const { file, enhanced, onProgress } = options;
  const frames = new FrameProcessor(options, settings);
  let ending: "stop" | "cancel" | null = null;
  let paused = false;
  let video: HTMLVideoElement | null = null;
  let recorder: MediaRecorder | null = null;

  /** Browsers slow down a hidden tab, so the recording waits until it is visible. */
  const waiting = () => paused || document.hidden;

  function update() {
    frames.setActive(!waiting());
    if (!video || !recorder || ending) return;
    if (waiting()) {
      video.pause();
      if (recorder.state === "recording") recorder.pause();
    } else {
      if (recorder.state === "paused") recorder.resume();
      if (!video.ended) video.play().catch(() => {}); // pausing at once rejects it
    }
  }

  async function processFrame(element: HTMLVideoElement) {
    const time = element.currentTime;
    const { width, height } = enhanced;
    await frames.process((context) => context.drawImage(element, 0, 0, width, height));
    onProgress({ time, frames: frames.frames, elapsed: frames.elapsed });
    return time;
  }

  async function run(): Promise<SavedVideo | null> {
    const url = URL.createObjectURL(file);
    const stream = enhanced.captureStream();
    const chunks: Blob[] = [];
    let failure: unknown = null;
    document.addEventListener("visibilitychange", update);
    try {
      video = await loadVideo(url);
      let lastTime = await processFrame(video);
      if (ending) return null;

      const mimeType = recorderType()!;
      const { width, height } = enhanced;
      recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: Math.max(1_000_000, width * height * 6),
      });
      recorder.ondataavailable = ({ data }) => data.size > 0 && chunks.push(data);
      recorder.onerror = (event) => (failure = event);
      const stopped = new Promise<void>((resolve) => (recorder!.onstop = () => resolve()));
      recorder.start(1000);
      // The recorder only notices changes, so the first frame is painted again.
      enhanced.getContext("2d")!.drawImage(enhanced, 0, 0);
      update();

      while (!ending && !failure && !video.error) {
        if (!waiting() && video.currentTime !== lastTime) {
          lastTime = await processFrame(video);
        } else if (video.ended) {
          break;
        } else {
          await sleep(5);
        }
      }
      if (ending === "cancel") return null;
      const complete = video.ended;
      if (recorder.state !== "inactive") recorder.stop();
      await stopped;
      if (failure || video.error) throw new Error("recording failed");
      const recording = new Blob(chunks, { type: mimeType });
      if (recording.size === 0) return null;
      const saved = await addDuration(recording, options.plan.extension, complete);
      if ((ending as string | null) !== "cancel") return saved;
      saved.release();
      return null;
    } catch (error) {
      if (ending === "cancel") return null;
      throw error;
    } finally {
      document.removeEventListener("visibilitychange", update);
      frames.dispose();
      if (recorder && recorder.state !== "inactive") recorder.stop();
      for (const track of stream.getTracks()) track.stop();
      if (video) closeVideo(video);
      URL.revokeObjectURL(url);
    }
  }

  return {
    result: run(),
    pause() {
      paused = true;
      update();
    },
    resume() {
      paused = false;
      update();
    },
    stop() {
      ending ??= "stop";
    },
    cancel() {
      ending = "cancel";
      frames.dispose();
    },
  };
}

/**
 * Recorded files do not contain their length, so players cannot jump in them. This
 * copies the encoded frames into a complete file, without encoding them again.
 */
async function addDuration(
  recording: Blob,
  extension: SavedVideo["extension"],
  complete: boolean,
): Promise<SavedVideo> {
  const store = await createStore();
  const input = openVideo(recording);
  try {
    const output = new Output({ format: outputFormat(extension), target: store.target });
    const conversion = await Conversion.init({ input, output, showWarnings: false });
    await conversion.execute();
    return await store.save(extension, complete);
  } catch (error) {
    store.discard();
    throw error;
  } finally {
    input.dispose();
  }
}
