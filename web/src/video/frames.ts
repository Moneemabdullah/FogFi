import { FogEngine } from "../engine/FogEngine";
import type { Settings } from "../settings";
import { VideoError, type JobOptions } from "./types";

/**
 * Scales a frame so that its longest side is at most `longest`. Never enlarges.
 * Both sides are even, because most video encoders need that.
 */
export function outputSize(width: number, height: number, longest: number) {
  const scale = Math.min(1, longest / Math.max(width, height));
  const even = (side: number) => Math.max(2, 2 * Math.floor((side * scale) / 2 + 0.01));
  return { width: even(width), height: even(height) };
}

/** Removes fog from one frame after another and shows both versions. */
export class FrameProcessor {
  frames = 0;
  private engine = new FogEngine();
  private before: CanvasRenderingContext2D;
  private after: CanvasRenderingContext2D;
  /** The video plays while it is recorded, so the engine has to keep up. */
  private live: boolean;
  private activeSince: number | null = performance.now();
  private activeTime = 0;

  constructor(
    { plan: { width, height, method }, original, enhanced }: JobOptions,
    private settings: Settings,
  ) {
    for (const canvas of [original, enhanced]) {
      canvas.width = width;
      canvas.height = height;
    }
    this.live = method === "recorded";
    // The pixels are read back after every frame, which is slow from the graphics card.
    this.before = original.getContext("2d", { willReadFrequently: true })!;
    this.after = enhanced.getContext("2d")!;
  }

  /** `draw` paints the frame. The result is on the "enhanced" canvas afterwards. */
  async process(draw: (context: CanvasRenderingContext2D) => void) {
    const { width, height } = this.before.canvas;
    draw(this.before);
    const pixels = this.before.getImageData(0, 0, width, height);
    try {
      const { image } = await this.engine.process(pixels, this.settings, {
        continues: this.frames > 0,
        live: this.live,
      });
      this.after.putImageData(image, 0, 0);
    } catch (error) {
      throw new VideoError(`Fog removal failed. ${error instanceof Error ? error.message : ""}`);
    }
    this.frames++;
  }

  /** Stops or continues the clock that measures the processing time. */
  setActive(active: boolean) {
    const now = performance.now();
    if (this.activeSince !== null) this.activeTime += now - this.activeSince;
    this.activeSince = active ? now : null;
  }

  /** Processing time in seconds, without pauses. */
  get elapsed() {
    const running = this.activeSince === null ? 0 : performance.now() - this.activeSince;
    return (this.activeTime + running) / 1000;
  }

  dispose() {
    this.engine.dispose();
  }
}
