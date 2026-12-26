import type { Mode } from "../settings";

/**
 * Longest side, in pixels, of the smaller copy on which each mode estimates the
 * fog. 0 = full size.
 *
 * Chosen by comparing four real foggy photos with their full-size result: at 320
 * the difference cannot be seen, at 192 only very thin objects, such as twigs in
 * front of fog, become a little lighter.
 */
export const ESTIMATION_SIDE: Record<Mode, number> = { fast: 192, balanced: 320, quality: 0 };

/**
 * Live pictures must keep up with the camera, so the engine searches details on a copy
 * with this longest side and does not remove noise. Photos and video files take the time.
 */
export const LIVE_SIDE = 240;
