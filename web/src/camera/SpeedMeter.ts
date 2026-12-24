const WINDOW = 1000; // milliseconds

/** Measures the speed from the frames finished in the last second. */
export class SpeedMeter {
  private frames: { at: number; duration: number }[] = [];

  add(at: number, duration = 0) {
    this.frames.push({ at, duration });
    // Two frames always stay, because one alone gives no speed on a slow device.
    while (this.frames.length > 2 && at - this.frames[0].at > WINDOW) this.frames.shift();
  }

  reset() {
    this.frames = [];
  }

  /** Frames per second, or null until two frames are finished. */
  rate(now: number): number | null {
    const count = this.frames.length;
    if (count < 2) return null;
    const first = this.frames[0].at;
    const last = this.frames[count - 1].at;
    // The second value makes the speed fall if no further frame arrives.
    return Math.min(((count - 1) * 1000) / (last - first), (count * 1000) / (now - first));
  }

  /** Average duration in milliseconds, or null without frames. */
  duration(): number | null {
    if (this.frames.length === 0) return null;
    return this.frames.reduce((sum, frame) => sum + frame.duration, 0) / this.frames.length;
  }
}
