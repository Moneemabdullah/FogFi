import type { Settings } from "../settings";
import { planExact, processExactly } from "./exact";
import { planRecorded, processByRecording } from "./recorded";
import { VideoError, type JobOptions, type VideoJob, type VideoPlan } from "./types";

export { canStoreOnDisk } from "./storage";

/** Finds out how this browser can process the video. Throws a VideoError if it cannot. */
export async function planVideo(file: File, settings: Settings): Promise<VideoPlan> {
  if (file.size === 0) throw new VideoError("This file is empty. Choose another video.");
  // A damaged file makes planExact fail. planRecorded then explains the problem.
  const plan =
    (await planExact(file, settings).catch(() => null)) ?? (await planRecorded(file, settings));
  if (plan.duration !== null && plan.duration <= 0) {
    throw new VideoError("This video has no length, so there is nothing to process.");
  }
  return plan;
}

export function processVideo(options: JobOptions, settings: Settings): VideoJob {
  const process = options.plan.method === "exact" ? processExactly : processByRecording;
  return process(options, settings);
}

/** Turns any error into a text that tells the user what to do. */
export function explainError(error: unknown): string {
  if (error instanceof VideoError) return error.message;
  const name = error instanceof Error ? error.name : "";
  if (name === "QuotaExceededError") {
    return "There is not enough free storage for the result. Free some space or choose a shorter video.";
  }
  if (name === "NotReadableError" || name === "NotFoundError") {
    return "The video file can no longer be read. It may have been moved or changed. Choose it again.";
  }
  return "The browser could not read or encode this video to the end. Try a lower processing resolution in the settings, or another video.";
}
