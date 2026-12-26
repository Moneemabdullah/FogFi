import type { Settings } from "../settings";

/** What the page sends to the worker. */
export interface EngineRequest {
  id: number;
  image: ImageData;
  settings: Settings;
  /** True if this frame follows the previous one in the same video. */
  continues: boolean;
  /** True if speed matters more than the best picture. */
  live: boolean;
}

/** What the worker sends back. */
export type EngineResponse =
  | { id: number; ok: true; image: ImageData; milliseconds: number }
  | { id: number; ok: false; message: string };
