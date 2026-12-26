import type { Settings } from "../settings";
import type { EngineRequest, EngineResponse } from "./protocol";

export interface FogResult {
  image: ImageData;
  /** Time spent removing fog, without copying to and from the worker. */
  milliseconds: number;
}

interface Pending {
  resolve: (result: FogResult) => void;
  reject: (error: Error) => void;
}

/**
 * Removes fog in a Web Worker. Create one per screen and call `dispose` when the
 * screen closes.
 *
 * To keep memory use bounded, wait for a result before sending the next frame.
 */
export class FogEngine {
  private worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  private pending = new Map<number, Pending>();
  private nextId = 0;
  private closed: Error | null = null;

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<EngineResponse>) => {
      const request = this.pending.get(data.id);
      this.pending.delete(data.id);
      if (data.ok) request?.resolve({ image: data.image, milliseconds: data.milliseconds });
      else request?.reject(new Error(data.message));
    };
    this.worker.onerror = () => {
      this.close(new Error("The fog-removal engine could not start or has crashed."));
    };
  }

  /**
   * Removes fog from one image.
   *
   * The pixels are moved to the worker, not copied: `image` is empty afterwards.
   * Pass `continues: true` for every frame of a video except the first,
   * and `live: true` if the result must keep up with a camera or a playing video.
   */
  process(
    image: ImageData,
    settings: Settings,
    { continues = false, live = false } = {},
  ): Promise<FogResult> {
    if (this.closed) return Promise.reject(this.closed);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const request: EngineRequest = { id, image, settings, continues, live };
      this.worker.postMessage(request, [image.data.buffer]);
    });
  }

  /** Stops the worker at once. Unfinished requests are rejected. */
  dispose() {
    this.close(new Error("The fog-removal engine was closed."));
  }

  private close(reason: Error) {
    this.closed = reason;
    this.worker.terminate();
    for (const request of this.pending.values()) request.reject(reason);
    this.pending.clear();
  }
}
