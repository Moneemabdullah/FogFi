import { FogEngine } from "../engine/FogEngine";
import type { Settings } from "../settings";
import { CameraProblem, openCamera, stopTracks } from "./openCamera";
import { SpeedMeter } from "./SpeedMeter";

const REPORT_INTERVAL = 500; // milliseconds between two updates of the numbers
const SILENCE = 3000; // milliseconds without a picture before the user is told
const SLOW_REPORTS = 4; // so that one slow moment does not show a warning

export interface Report {
  /** Finished frames per second, measured. Null until it is known. */
  fps: number | null;
  /** Average time to remove the fog from one frame, measured. */
  milliseconds: number | null;
  width: number;
  height: number;
  /** At least one enhanced picture is on the screen, so it can be saved. */
  hasPicture: boolean;
  /** What keeps the speed below the limit, if anything does. */
  slow: "device" | "camera" | null;
  /** The camera is open but sends no pictures. */
  silent: boolean;
}

export interface CameraEvents {
  onRunning: () => void;
  onCameras: (cameras: MediaDeviceInfo[], currentId: string) => void;
  onReport: (report: Report) => void;
  /** The session has closed itself because of this problem. */
  onProblem: (message: string) => void;
}

/**
 * One use of the camera, from Start to Stop: opens it, removes fog from its
 * frames and draws them. It cannot be restarted. Create a new one instead.
 *
 * `close` may be called at any time, even while the permission question is open.
 */
export class CameraSession {
  private closed = false;
  private paused = false; // the page is hidden
  private stream: MediaStream | null = null;
  private engine: FogEngine | null = null;
  private reportTimer = 0;
  private frameCallback = 0;
  private readonly hasFrameCallback = "requestVideoFrameCallback" in HTMLVideoElement.prototype;

  private busy = false; // the engine works on a frame
  private fresh = false; // the video shows a frame that was not processed yet
  private hasPicture = false;
  private continues = false; // the next frame follows the previous one
  private nextDue = 0; // earliest time for the next frame, because of the limit
  private lastVideoTime = -1;
  private lastPicture = 0;
  private slowReports = 0;
  private width = 0;
  private height = 0;

  private readonly finished = new SpeedMeter();
  private readonly received = new SpeedMeter();
  private readonly input = document.createElement("canvas");
  private readonly inputContext = this.input.getContext("2d", { willReadFrequently: true });

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly output: HTMLCanvasElement,
    private settings: Settings,
    private readonly events: CameraEvents,
  ) {}

  async open(deviceId?: string) {
    try {
      const stream = await openCamera(deviceId);
      // The user may have pressed Stop or left while the question was open.
      if (this.closed) return stopTracks(stream);
      this.stream = stream;
      // Not sent for our own stop(), only if the camera disappears.
      stream.getVideoTracks()[0].addEventListener("ended", this.onEnded);

      this.engine = new FogEngine();
      this.video.srcObject = stream;
      // Not awaited, because it never finishes if the camera sends no picture.
      this.video.play().catch(this.failToStart);

      document.addEventListener("visibilitychange", this.onVisibility);
      navigator.mediaDevices.addEventListener?.("devicechange", this.listCameras);
      this.reportTimer = window.setInterval(this.report, REPORT_INTERVAL);
      this.lastPicture = performance.now();
      this.paused = document.hidden;
      this.events.onRunning();
      void this.listCameras();
      if (!this.paused) this.waitForFrame();
    } catch (error) {
      this.failToStart(error);
    }
  }

  /** Applies from the next frame on. */
  setSettings(settings: Settings) {
    if (settings.mode !== this.settings.mode || settings.frameSize !== this.settings.frameSize) {
      this.beginAgain();
    }
    if (settings.cameraFps !== this.settings.cameraFps) {
      this.nextDue = 0;
      this.slowReports = 0;
    }
    this.settings = settings;
  }

  /** Switches the camera off and frees everything. Safe to call twice. */
  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.reportTimer);
    this.cancelFrame();
    document.removeEventListener("visibilitychange", this.onVisibility);
    navigator.mediaDevices?.removeEventListener?.("devicechange", this.listCameras);
    if (this.stream) {
      this.stream.getVideoTracks()[0].removeEventListener("ended", this.onEnded);
      stopTracks(this.stream);
      // A newer session may already use the same video element.
      if (this.video.srcObject === this.stream) this.video.srcObject = null;
    }
    this.engine?.dispose();
  }

  private failToStart = (error: unknown) =>
    this.fail(
      error instanceof CameraProblem
        ? error.message
        : `The live picture could not be started. Press Start again, or reload the page. (${text(error)})`,
    );

  private fail(message: string) {
    if (this.closed) return;
    this.close();
    this.events.onProblem(message);
  }

  /** Call when the next frame does not follow the last one, and measure anew. */
  private beginAgain() {
    this.continues = false;
    this.finished.reset();
    this.received.reset();
    this.slowReports = 0;
  }

  private onEnded = () =>
    this.fail(
      "The camera was disconnected, or its permission was withdrawn. Check the cable and the camera permission, then press Start again.",
    );

  private onVisibility = () => {
    this.paused = document.hidden;
    this.cancelFrame();
    if (this.paused) return;
    this.beginAgain();
    this.lastPicture = performance.now();
    // Phones may pause the video themselves while the page is hidden.
    this.video.play().catch(() => {});
    this.waitForFrame();
  };

  private listCameras = async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (this.closed || !this.stream) return;
      const currentId = this.stream.getVideoTracks()[0].getSettings().deviceId ?? "";
      this.events.onCameras(
        devices.filter((device) => device.kind === "videoinput"),
        currentId,
      );
    } catch {
      // Without the list there is nothing to choose. The open camera still works.
    }
  };

  // Frames

  private waitForFrame() {
    this.frameCallback = this.hasFrameCallback
      ? this.video.requestVideoFrameCallback(this.onFrame)
      : requestAnimationFrame(this.onScreenRefresh);
  }

  private cancelFrame() {
    if (this.hasFrameCallback) this.video.cancelVideoFrameCallback(this.frameCallback);
    else cancelAnimationFrame(this.frameCallback);
  }

  private onFrame = () => {
    this.waitForFrame();
    this.lastPicture = performance.now();
    this.received.add(this.lastPicture);
    this.fresh = true;
    void this.processNewest();
  };

  /** For browsers that do not report new video frames. */
  private onScreenRefresh = () => {
    if (this.video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = this.video.currentTime;
      this.onFrame();
    } else {
      this.waitForFrame();
    }
  };

  /**
   * Processes what the video shows now. Frames that arrive while the engine is
   * busy are skipped, never queued, so the picture does not fall behind.
   */
  private async processNewest() {
    if (this.closed || this.paused || this.busy || !this.fresh || !this.engine) return;
    const now = performance.now();
    const interval = 1000 / this.settings.cameraFps;
    // Frames never arrive exactly on time. The small tolerance avoids skipping one
    // that is slightly early, and adding to nextDue keeps the average at the limit.
    if (now < this.nextDue - interval / 4) return;

    this.busy = true;
    this.fresh = false;
    try {
      const frame = this.readFrame();
      if (frame) {
        this.nextDue = Math.max(this.nextDue + interval, now);
        const { continues } = this;
        this.continues = true;
        const result = await this.engine.process(frame, this.settings, {
          continues,
          live: true,
        });
        if (this.closed) return;
        this.draw(result.image);
        // Not counted if the settings changed or the page was hidden meanwhile.
        if (this.continues) this.finished.add(performance.now(), result.milliseconds);
      }
    } catch (error) {
      this.fail(
        `The fog removal stopped. Press Start to try again. If it happens again, choose a lower resolution or reload the page. (${text(error)})`,
      );
      return;
    } finally {
      this.busy = false;
    }
    // A newer frame may have arrived meanwhile.
    void this.processNewest();
  }

  private readFrame(): ImageData | null {
    // Read every time: turning a phone swaps width and height.
    const { videoWidth, videoHeight } = this.video;
    if (!videoWidth || !videoHeight) return null;
    if (!this.inputContext) throw new Error("this browser gives no access to the pixels");

    const scale = Math.min(1, this.settings.frameSize / Math.max(videoWidth, videoHeight));
    const width = Math.max(1, Math.round(videoWidth * scale));
    const height = Math.max(1, Math.round(videoHeight * scale));
    if (width !== this.width || height !== this.height) {
      this.width = this.input.width = width;
      this.height = this.input.height = height;
      this.beginAgain();
    }
    this.inputContext.drawImage(this.video, 0, 0, width, height);
    return this.inputContext.getImageData(0, 0, width, height);
  }

  private draw(image: ImageData) {
    // Setting the size clears the canvas, so do it only when it changes.
    if (this.output.width !== image.width || this.output.height !== image.height) {
      this.output.width = image.width;
      this.output.height = image.height;
    }
    this.output.getContext("2d")?.putImageData(image, 0, 0);
    this.hasPicture = true;
  }

  // Measurements

  private report = () => {
    if (this.paused) return;
    const now = performance.now();
    const limit = this.settings.cameraFps;
    const fps = this.finished.rate(now);
    const cameraFps = this.received.rate(now);
    this.slowReports = fps !== null && fps < limit * 0.85 ? this.slowReports + 1 : 0;
    const cameraIsSlow = cameraFps !== null && cameraFps < limit * 0.9;
    const keepsUp = fps !== null && cameraFps !== null && fps >= cameraFps * 0.85;

    this.events.onReport({
      fps,
      milliseconds: this.finished.duration(),
      width: this.width,
      height: this.height,
      hasPicture: this.hasPicture,
      slow:
        this.slowReports < SLOW_REPORTS ? null : cameraIsSlow && keepsUp ? "camera" : "device",
      silent: now - this.lastPicture > SILENCE,
    });
  };
}

function text(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
