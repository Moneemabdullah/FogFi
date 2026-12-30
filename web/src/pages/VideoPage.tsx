import { useEffect, useRef, useState } from "react";
import { Effects } from "../Effects";
import { isVideo, useFileDrop, type ScreenProps } from "../files";
import { keepScreenOn } from "../keepScreenOn";
import { useSettings } from "../settings";
import type { Progress, SavedVideo, VideoJob, VideoPlan } from "../video/types";
import "./VideoPage.css";

type Phase = "empty" | "checking" | "ready" | "working" | "paused" | "finishing" | "done";

interface Source {
  file: File;
  url: string;
}

interface Result {
  url: string;
  name: string;
  size: number;
  complete: boolean;
}

// Loaded only when needed, because the code that reads and writes videos is large.
const loadVideoCode = () => import("../video");

const NO_PROGRESS: Progress = { time: 0, frames: 0, elapsed: 0 };

export function VideoPage({ incoming, open }: ScreenProps) {
  const { settings } = useSettings();
  const [phase, setPhase] = useState<Phase>("empty");
  const [source, setSource] = useState<Source | null>(null);
  const [playable, setPlayable] = useState(true);
  const [plan, setPlan] = useState<VideoPlan | null>(null);
  const [inMemory, setInMemory] = useState(false);
  const [progress, setProgress] = useState(NO_PROGRESS);
  const [result, setResult] = useState<Result | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const original = useRef<HTMLCanvasElement>(null);
  const enhanced = useRef<HTMLCanvasElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const mainButton = useRef<HTMLButtonElement>(null);
  const job = useRef<VideoJob | null>(null);
  const freeSource = useRef(() => {});
  const freeResult = useRef(() => {});
  /** Changes with every new file, so that late answers for an older one are ignored. */
  const visit = useRef(0);

  /** Stops all work and frees the files of the previous video. */
  function cleanUp() {
    visit.current++;
    job.current?.cancel();
    job.current = null;
    freeSource.current();
    freeResult.current();
  }
  useEffect(() => {
    if (incoming instanceof File) void choose(incoming);
    return cleanUp;
  }, []);

  const active = phase === "working" || phase === "finishing";
  useEffect(() => (active ? keepScreenOn() : undefined), [active]);

  async function choose(file: File) {
    cleanUp();
    const current = visit.current;
    // The address lets the browser play the file from the disk, without loading it whole.
    const url = URL.createObjectURL(file);
    freeSource.current = () => URL.revokeObjectURL(url);
    setSource({ file, url });
    setPlayable(true);
    setPlan(null);
    setResult(null);
    setProgress(NO_PROGRESS);
    setMessage("");
    setError("");
    setPhase("checking");
    try {
      const video = await loadVideoCode();
      const newPlan = await video.planVideo(file, settings);
      if (visit.current !== current) return;
      setPlan(newPlan);
      setInMemory(!video.canStoreOnDisk());
      setPhase("ready");
    } catch (reason) {
      if (visit.current !== current) return;
      setError(await explain(reason, file));
      setSource(null);
      setPhase("empty");
    }
  }

  async function start() {
    if (!source || !plan || !original.current || !enhanced.current) return;
    const current = visit.current;
    const { file } = source;
    player.current?.pause();
    freeResult.current();
    setResult(null);
    setProgress(NO_PROGRESS);
    setMessage("");
    setError("");
    setPhase("working");
    try {
      const video = await loadVideoCode();
      // The screen was closed or another file chosen in the meantime.
      if (visit.current !== current || !original.current || !enhanced.current) return;
      let lastUpdate = 0;
      let latest = NO_PROGRESS;
      const newJob = video.processVideo(
        {
          file,
          plan,
          original: original.current,
          enhanced: enhanced.current,
          onProgress(progress) {
            latest = progress;
            // Numbers that change faster than this cannot be read anyway.
            if (performance.now() - lastUpdate < 200) return;
            lastUpdate = performance.now();
            if (visit.current === current) setProgress(progress);
          },
        },
        settings,
      );
      job.current = newJob;
      const saved = await newJob.result;
      if (visit.current !== current) {
        saved?.release();
        return;
      }
      setProgress(latest);
      if (saved) showResult(saved, file);
      else {
        setMessage("Stopped before a usable part was finished. The result was discarded.");
        setPhase("ready");
      }
    } catch (reason) {
      if (visit.current !== current) return;
      // Otherwise choosing the same file again would do nothing.
      if (input.current) input.current.value = "";
      setError(`${await explain(reason, file)} The unfinished result was discarded.`);
      setPhase("ready");
    } finally {
      if (visit.current === current) job.current = null;
    }
  }

  function showResult(saved: SavedVideo, file: File) {
    const url = URL.createObjectURL(saved.blob);
    freeResult.current = () => {
      URL.revokeObjectURL(url);
      saved.release();
      freeResult.current = () => {};
    };
    setResult({
      url,
      name: `${file.name.replace(/\.[^.]*$/, "") || "video"}-fogfi.${saved.extension}`,
      size: saved.blob.size,
      complete: saved.complete,
    });
    setPhase("done");
  }

  function pause() {
    job.current?.pause();
    setPhase("paused");
  }

  function resume() {
    job.current?.resume();
    setPhase("working");
  }

  function stop() {
    job.current?.stop();
    setPhase("finishing");
    mainButton.current?.focus(); // the Stop button disappears
  }

  function mainAction() {
    if (phase === "working") pause();
    else if (phase === "paused") resume();
    else if (phase !== "finishing") void start();
  }

  const running = phase === "working" || phase === "paused" || phase === "finishing";
  const dragging = useFileDrop((files) => {
    if (running) return; // a stray file must not end a long job
    if (files.length !== 1) setError("Drop one video at a time.");
    else if (isVideo(files[0])) void choose(files[0]);
    else open(files[0]);
  });
  const duration = plan?.duration ?? null;
  const share = duration ? Math.min(1, progress.time / duration) : null;
  const speed = progress.elapsed > 0 ? progress.frames / progress.elapsed : 0;

  return (
    <div className={source ? "workspace" : "workspace empty"}>
      <h1 className={source ? "hidden-title" : ""}>Video</h1>

      {source && (
        <div className={`picture video-previews${running ? " running" : result ? " finished" : ""}`}>
          <figure className="video-original">
            <figcaption>Original</figcaption>
            {/* While processing, the canvas shows the frame that belongs to the result. */}
            {playable ? (
              <video
                ref={player}
                src={source.url}
                controls
                playsInline
                preload="auto"
                aria-label="Original video"
                hidden={running}
                onError={() => setPlayable(false)}
              />
            ) : (
              !running && (
                <p className="muted">This browser cannot play the original here.</p>
              )
            )}
            <canvas ref={original} role="img" aria-label="Original frame" hidden={!running} />
          </figure>
          <figure hidden={!running && !result}>
            <figcaption>Fog removed</figcaption>
            {result && (
              <video
                src={result.url}
                controls
                playsInline
                preload="auto"
                aria-label="Enhanced video"
              />
            )}
            <canvas ref={enhanced} role="img" aria-label="Enhanced frame" hidden={!running} />
          </figure>
        </div>
      )}

      <div className="controls">
      <section className={`panel${dragging ? " over" : ""}`} aria-label="Video file">
        {source && <h2 className="file-name">{source.file.name}</h2>}
        <label className="field video-file">
          {source ? "Choose another video" : "Choose a video"}
          <input
            ref={input}
            type="file"
            accept="video/*,.mkv,.mov"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void choose(file); // otherwise the file dialog was cancelled
            }}
          />
          <small>
            MP4 and WebM work in most browsers.
            {running && " Choosing another video ends the current one."}
          </small>
        </label>
        {plan && !running && phase !== "done" && (
          <dl className="stats">
            <Stat label="Result size" value={`${plan.width} × ${plan.height} pixels`} />
            <Stat label="Length" value={duration === null ? "unknown" : formatTime(duration)} />
            <Stat label="Sound" value={SOUND[plan.sound]} />
            <Stat label="Saved as" value={plan.extension === "mp4" ? "MP4" : "WebM"} />
          </dl>
        )}
        {plan?.sound === "lost" && (
          <p className="notice">The new video will have no sound.</p>
        )}
        {plan?.method === "recorded" && (
          <p className="notice">
            This browser can only record while the video plays at normal speed. Frames are
            skipped if your device is too slow, and the picture can lag by a moment. Keep this
            tab visible: processing pauses while it is hidden.
          </p>
        )}
        {plan && inMemory && (
          <p className="notice">
            This browser keeps the result in memory until you download it. Long videos may
            fail, so process them in shorter parts.
          </p>
        )}
        {plan && !running && <Effects />}
        {plan && (
          <div className="actions">
            {/* One button, so that keyboard focus stays on it. */}
            <button
              ref={mainButton}
              type="button"
              className={result ? "" : "primary"}
              aria-disabled={phase === "finishing"}
              onClick={mainAction}
            >
              {phase === "working"
                ? "Pause"
                : phase === "paused"
                  ? "Resume"
                  : phase === "finishing"
                    ? "Finishing…"
                    : result
                      ? "Process again"
                      : "Remove fog"}
            </button>
            {result && (
              <a className="button primary video-download" href={result.url} download={result.name}>
                Download {result.name} ({formatSize(result.size)})
              </a>
            )}
            {(phase === "working" || phase === "paused") && (
              <button type="button" onClick={stop}>
                Stop
              </button>
            )}
          </div>
        )}
      </section>

      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      <p className={message || STATUS[phase] ? "notice" : "video-silent"} role="status">
        {message || (phase === "done" && result && !result.complete
          ? "Stopped. The part finished so far is ready to download."
          : STATUS[phase])}
      </p>

      {(running || phase === "done") && (
        <section className="panel" aria-label="Progress">
          {share !== null && (
            <progress className="video-progress" aria-label="Progress" value={share} />
          )}
          <dl className="stats">
            {share !== null && (
              <Stat label="Progress" value={`${Math.floor(share * 100)} %`} />
            )}
            <Stat
              label="Position"
              value={
                duration === null
                  ? formatTime(progress.time)
                  : `${formatTime(progress.time)} of ${formatTime(duration)}`
              }
            />
            <Stat label="Processed frames" value={String(progress.frames)} />
            <Stat label="Speed" value={`${speed.toFixed(1)} frames per second`} />
          </dl>
        </section>
      )}
      </div>
    </div>
  );
}

const SOUND = { kept: "kept", none: "none in the original", lost: "not kept" };

const STATUS: Record<Phase, string> = {
  empty: "",
  checking: "Checking the video…",
  ready: "",
  working: "Removing fog…",
  paused: "Paused.",
  finishing: "Finishing the file…",
  done: "Finished. The new video is ready to download.",
};

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

async function explain(reason: unknown, file: File) {
  try {
    await file.slice(0, 1).arrayBuffer();
  } catch {
    return "The video file can no longer be read. It may have been moved or changed. Choose it again.";
  }
  try {
    return (await loadVideoCode()).explainError(reason);
  } catch {
    return "Part of FogFi could not be loaded. Check your connection and reload the page.";
  }
}

function formatTime(seconds: number) {
  const tenths = Math.round(seconds * 10);
  const minutes = Math.floor(tenths / 600);
  return `${minutes}:${((tenths % 600) / 10).toFixed(1).padStart(4, "0")}`;
}

function formatSize(bytes: number) {
  const megabytes = bytes / 1_000_000;
  return megabytes < 0.1 ? `${Math.ceil(bytes / 1000)} KB` : `${megabytes.toFixed(1)} MB`;
}
