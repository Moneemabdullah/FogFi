import type { Settings } from "../settings";
import type { EngineRequest, EngineResponse, FogResult, FogSteps } from "./protocol";

export type { FogResult, FogSteps };

interface Pending {
  resolve: (result: FogResult | FogSteps) => void;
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
      if (data.ok) request?.resolve(data.result);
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
    const id = this.nextId++;
    return this.send({ kind: "remove", id, image, settings, continues, live }) as Promise<FogResult>;
  }

  /**
   * Returns the picture after each step. It needs memory for five pictures, so pass a
   * small copy. `image` is empty afterwards.
   */
  explain(image: ImageData, settings: Settings): Promise<FogSteps> {
    const id = this.nextId++;
    return this.send({ kind: "explain", id, image, settings }) as Promise<FogSteps>;
  }

  private send(request: EngineRequest): Promise<FogResult | FogSteps> {
    if (this.closed) return Promise.reject(this.closed);
    return new Promise((resolve, reject) => {
      this.pending.set(request.id, { resolve, reject });
      this.worker.postMessage(request, [request.image.data.buffer]);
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
