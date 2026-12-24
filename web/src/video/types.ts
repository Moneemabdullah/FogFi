/** An error whose message is written for the user. */
export class VideoError extends Error {}

/** What FogFi found out about a video before processing it. */
export interface VideoPlan {
  /**
   * "exact": every frame is decoded, processed and saved with its own time.
   * "recorded": for browsers that cannot do that. The video plays once at normal
   * speed while the result is recorded, so frames can be skipped.
   */
  method: "exact" | "recorded";
  /** Size of the result in pixels. */
  width: number;
  height: number;
  /** Length in seconds, or null if the file does not tell. */
  duration: number | null;
  /** "lost" means that the video has sound, or may have, but the result will not. */
  sound: "kept" | "none" | "lost";
  extension: "mp4" | "webm";
}

export interface Progress {
  /** Position in the video, in seconds. */
  time: number;
  frames: number;
  /** Processing time in seconds, without pauses. */
  elapsed: number;
}

export interface SavedVideo {
  blob: Blob;
  extension: "mp4" | "webm";
  /** False if the user stopped before the end. */
  complete: boolean;
  /** Deletes the stored result. */
  release: () => void;
}

export interface JobOptions {
  file: File;
  plan: VideoPlan;
  /** Shows each frame before and after fog removal. */
  original: HTMLCanvasElement;
  enhanced: HTMLCanvasElement;
  onProgress: (progress: Progress) => void;
}

export interface VideoJob {
  pause: () => void;
  resume: () => void;
  /** Ends early and keeps the part that is finished. */
  stop: () => void;
  /** Ends at once and throws everything away. */
  cancel: () => void;
  /** The result, or null if there is nothing to keep. */
  result: Promise<SavedVideo | null>;
}
