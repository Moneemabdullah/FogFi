import type { Settings } from "../settings";

/** What the page sends to the worker. */
export type EngineRequest = RemoveRequest | ExplainRequest;

export interface RemoveRequest {
  kind: "remove";
  id: number;
  image: ImageData;
  settings: Settings;
  /** True if this frame follows the previous one in the same video. */
  continues: boolean;
  /** True if speed matters more than the best picture. */
  live: boolean;
}

export interface ExplainRequest {
  kind: "explain";
  id: number;
  image: ImageData;
  settings: Settings;
}

export interface FogResult {
  image: ImageData;
  /** Time spent removing fog, without copying to and from the worker. */
  milliseconds: number;
  /** Share of the fog that was removed, 0 to 1. Differs from the setting if it is automatic. */
  strength: number;
}

/** The picture after each step of the engine, all in the size of the input. */
export interface FogSteps {
  /** Darkest value near each pixel. Bright = much fog. */
  darkChannel: ImageData;
  /** Share of the light that passes the fog, before smoothing. Bright = little fog. */
  roughTransmission: ImageData;
  /** The same after the guided filter, with the sky protected. */
  transmission: ImageData;
  /** The picture without the fog, before contrast and details are raised. */
  clear: ImageData;
  /** The final result. */
  enhanced: ImageData;
  /** Estimated colour of the fog: red, green and blue, 0 to 255. */
  light: [number, number, number];
  strength: number;
}

/** What the worker sends back. */
export type EngineResponse =
  | { id: number; ok: true; result: FogResult | FogSteps }
  | { id: number; ok: false; message: string };
