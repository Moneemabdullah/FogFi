import { useEffect, useRef, useState } from "react";
import { Effects } from "../Effects";
import { CameraSession, type Report } from "../camera/CameraSession";
import type { ScreenProps } from "../files";
import { keepScreenOn } from "../keepScreenOn";
import { CAMERA_RATES, FRAME_SIZES, useSettings, type Mode } from "../settings";
import "./CameraPage.css";

export function CameraPage({ incoming }: ScreenProps) {
  const { settings, update } = useSettings();
  const [status, setStatus] = useState<"off" | "starting" | "running">("off");
  const [problem, setProblem] = useState("");
  const [message, setMessage] = useState("");
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [cameraId, setCameraId] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const enhanced = useRef<HTMLCanvasElement>(null);
  const session = useRef<CameraSession | null>(null);

  useEffect(() => {
    if (incoming === "camera") start();
    // Leaving the screen must switch the camera off.
    return () => session.current?.close();
  }, []);

  useEffect(() => session.current?.setSettings(settings), [settings]);

  useEffect(() => (status === "running" ? keepScreenOn() : undefined), [status]);

  function start(deviceId?: string) {
    if (!video.current || !enhanced.current) return;
    // Many phones cannot open a second camera while the first is still on.
    session.current?.close();
    const canvas = enhanced.current;
    canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    setProblem("");
    setMessage("");
    setReport(null);
    setStatus("starting");
    session.current = new CameraSession(video.current, canvas, settings, {
      onRunning: () => setStatus("running"),
      onCameras: (list, currentId) => {
        setCameras(list);
        setCameraId(currentId);
      },
      onReport: setReport,
      onProblem: (text) => {
        setProblem(text);
        setStatus("off");
      },
    });
    void session.current.open(deviceId);
  }

  function stop() {
    session.current?.close();
    setMessage("");
    setStatus("off");
  }

  function saveSnapshot() {
    enhanced.current?.toBlob((blob) => {
      if (!blob) {
        setMessage("The snapshot could not be saved. Choose a lower resolution and try again.");
        return;
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `fogfi-camera-${new Date().toISOString().slice(0, 19).replaceAll(":", "-")}.png`;
      link.click();
      // The browser needs the address for a moment to save the file.
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      setMessage(`Snapshot sent to your downloads: ${link.download}`);
    }, "image/png");
  }

  const advice =
    settings.mode === "fast" && settings.frameSize === FRAME_SIZES[0]
      ? "These are already the fastest ones, so a lower frame limit only saves battery."
      : "Choose the Fast mode or a lower resolution for smoother movement.";
  const on = status !== "off";
  return (
    <div className={on ? "workspace" : "workspace empty"}>
      <h1 className={on ? "hidden-title" : ""}>Live Camera</h1>

      {/* Always in the page, because the session needs both elements to start. */}
      <div className="picture camera-views" hidden={!on}>
        <figure className="camera-enhanced">
          <canvas
            ref={enhanced}
            width="640"
            height="480"
            role="img"
            aria-label="Live picture without fog"
          />
          <figcaption>Fog removed</figcaption>
        </figure>
        <figure className="camera-original">
          {/* Without playsInline and muted, iPhones open the video in full screen or
              refuse to play it. */}
          <video ref={video} playsInline muted aria-label="Live picture from the camera" />
          <figcaption>Original</figcaption>
        </figure>
      </div>

      <div className="controls">
        <div className="actions">
          {/* One button, so that keyboard focus stays on it. */}
          <button type="button" className="primary" onClick={() => (on ? stop() : start())}>
            {on ? "Stop" : "Start camera"}
          </button>
          {on && (
            <button type="button" disabled={!report?.hasPicture} onClick={saveSnapshot}>
              Save snapshot
            </button>
          )}
        </div>
      {!on && (
        <p className="muted">
          See through fog live. The pictures stay on this device, and there is no sound
          recording.
        </p>
      )}

      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      {status === "starting" && (
        <p className="muted" role="status">
          Starting the camera. If your browser asks, allow FogFi to use it.
        </p>
      )}

      {status === "running" && (
        <>
          {/* Below the pictures, so that they do not jump when it appears. */}
          {message && (
            <p className="muted" role="status">
              {message}
            </p>
          )}
          {report?.silent && (
            <p className="notice error" role="alert">
              The camera sends no pictures. Check its privacy switch and whether another
              app uses it, or press Stop and start again.
            </p>
          )}
          <dl className="stats">
            <div>
              <dt>Speed</dt>
              <dd data-testid="fps">
                {report?.fps ? `${report.fps.toFixed(1)} FPS` : "measuring…"}
              </dd>
            </div>
            <div>
              <dt>Processing time</dt>
              <dd data-testid="milliseconds">
                {report?.milliseconds ? `${report.milliseconds.toFixed(0)} ms` : "measuring…"}
              </dd>
            </div>
            <div>
              <dt>Processed size</dt>
              <dd data-testid="size">
                {report?.width ? `${report.width} × ${report.height}` : "measuring…"}
              </dd>
            </div>
          </dl>
          {report?.slow && !report.silent && (
            <p className="notice" role="status">
              {report.slow === "device"
                ? `This device is too slow for ${settings.cameraFps} frames per second at these settings. ${advice}`
                : `The camera itself sends fewer than ${settings.cameraFps} frames per second. More light often helps.`}
            </p>
          )}
        </>
      )}

      <section aria-label="Camera settings">
        <Effects />
        <div className="camera-settings">
          {on && cameras.length > 1 && (
            <label className="field">
              Camera
              <select
                value={cameraId}
                disabled={status === "starting"}
                onChange={(event) => start(event.target.value)}
              >
                {cameras.map((camera, index) => (
                  <option key={camera.deviceId} value={camera.deviceId}>
                    {camera.label || `Camera ${index + 1}`}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            Mode
            <select
              value={settings.mode}
              onChange={(event) => update({ mode: event.target.value as Mode })}
            >
              <option value="fast">Fast</option>
              <option value="balanced">Balanced</option>
              <option value="quality">Quality</option>
            </select>
          </label>
          <label className="field">
            Resolution
            <select
              value={settings.frameSize}
              onChange={(event) => update({ frameSize: Number(event.target.value) })}
            >
              {FRAME_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size} pixels
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Frame limit
            <select
              value={settings.cameraFps}
              onChange={(event) => update({ cameraFps: Number(event.target.value) })}
            >
              {CAMERA_RATES.map((rate) => (
                <option key={rate} value={rate}>
                  {rate} per second
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>
      </div>
    </div>
  );
}
