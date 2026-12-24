import { useEffect, useRef, useState } from "react";
import { FogEngine } from "../engine/FogEngine";
import { CompareSlider } from "../images/CompareSlider";
import {
  PHOTO_TYPES,
  downloadName,
  freeCanvas,
  openPhoto,
  readPixels,
  toCanvas,
  toPng,
  type Photo,
} from "../images/openPhoto";
import { useSettings } from "../settings";
import "./ImagePage.css";

interface Result {
  photo: Photo;
  canvas: HTMLCanvasElement;
  milliseconds: number;
}

/**
 * The last good file, so that the photo is still there after a visit to the
 * Settings page. A File is only a reference: it keeps no pixels in memory.
 */
let lastFile: File | null = null;

export function ImagePage() {
  const { settings, update } = useSettings();
  const [file, setFile] = useState(lastFile);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [opening, setOpening] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { downloading, download } = useDownload(setError);

  // A result belongs to one photo. Do not show it with the next one.
  const current = result && result.photo === photo ? result : null;
  const busy = opening || removing;

  // Step 1: open the file. A newer file, or leaving the screen, cancels it.
  useEffect(() => {
    if (!file) return;
    const abort = new AbortController();
    const { signal } = abort;
    setError("");
    setOpening(true);
    openPhoto(file, signal)
      .then(
        (opened) => {
          if (signal.aborted) return freeCanvas(opened.canvas);
          lastFile = file;
          setPhoto(opened);
          setResult(null);
        },
        (reason: Error) => {
          if (!signal.aborted) setError(reason.message);
        },
      )
      .finally(() => {
        if (!signal.aborted) setOpening(false);
      });
    return () => abort.abort();
  }, [file]);

  // Step 2: remove the fog, again after every change of the settings.
  useEffect(() => {
    if (!photo) return;
    let active = true; // false when something newer has started
    setError("");
    setRemoving(true);
    // One engine per run: WebAssembly memory never shrinks, so an idle engine
    // would keep hundreds of megabytes after a large photo.
    const engine = new FogEngine();
    const removeFog = async () => engine.process(readPixels(photo.canvas), settings);
    removeFog()
      .then(({ image, milliseconds }) => {
        if (active) setResult({ photo, canvas: toCanvas(image), milliseconds });
      })
      .catch((reason: Error) => {
        if (!active) return;
        console.warn("Fog removal failed:", reason);
        setResult(null);
        setError("The fog could not be removed. Choose the photo again, or try a smaller one.");
      })
      .finally(() => {
        engine.dispose();
        if (active) setRemoving(false);
      });
    return () => {
      active = false;
      engine.dispose(); // stops outdated work at once
    };
  }, [photo, settings]);

  // Free the pixels when a picture is replaced or the screen closes.
  useEffect(() => () => void (photo && freeCanvas(photo.canvas)), [photo]);
  useEffect(() => () => void (result && freeCanvas(result.canvas)), [result]);

  // The whole window accepts a photo. Otherwise the browser would leave FogFi
  // and open the file if the user misses the marked area.
  useEffect(() => {
    // Leaves other drags alone, such as selected text.
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files");
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (!event.relatedTarget) setDragging(false); // left the window
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      const files = event.dataTransfer?.files;
      if (files?.length === 1) setFile(files[0]);
      else setError("Drop one JPG, PNG or WebP photo from your device.");
    };
    addEventListener("dragover", onDragOver);
    addEventListener("dragleave", onDragLeave);
    addEventListener("drop", onDrop);
    return () => {
      removeEventListener("dragover", onDragOver);
      removeEventListener("dragleave", onDragLeave);
      removeEventListener("drop", onDrop);
    };
  }, []);

  const status = opening ? "Opening the photo…" : removing ? "Removing fog…" : current ? "Done." : "";
  const scaled = photo && photo.originalWidth !== photo.canvas.width;

  return (
    <>
      <h1>Image</h1>
      <p className="muted">Remove fog from a photo. It never leaves your device.</p>

      <section className={`panel drop-zone${dragging ? " over" : ""}`} aria-label="Choose a photo">
        <button type="button" className="primary" onClick={() => input.current?.click()}>
          {photo ? "Choose another photo" : "Choose a photo"}
        </button>
        <input
          ref={input}
          type="file"
          hidden
          accept={PHOTO_TYPES}
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            if (chosen) setFile(chosen);
            // Otherwise choosing the same file again would do nothing.
            event.target.value = "";
          }}
        />
        <p className="muted">or drop a JPG, PNG or WebP here</p>
      </section>

      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}

      <fieldset className="panel">
        <legend>Method</legend>
        <div className="choices">
          <label className="choice">
            <input
              type="radio"
              name="method"
              checked={!settings.clahe}
              onChange={() => update({ clahe: false })}
            />
            <span>
              <strong>DCP only</strong>
              <small>Removes fog</small>
            </span>
          </label>
          <label className="choice">
            <input
              type="radio"
              name="method"
              checked={settings.clahe}
              onChange={() => update({ clahe: true })}
            />
            <span>
              <strong>DCP + CLAHE</strong>
              <small>Also raises contrast</small>
            </span>
          </label>
        </div>
      </fieldset>

      {/* Always on the page, because screen readers only announce changes. */}
      <div className={status && "notice progress"} role="status">
        {status}
        {/* Without a value, the bar moves to show that the work is not finished. */}
        {status && <progress value={busy ? undefined : 1} aria-label="Progress" />}
      </div>

      {photo && (
        <section className="panel" aria-label="Result" aria-busy={busy}>
          <h2 className="file-name">{photo.name}</h2>
          {scaled && (
            <p>
              This photo has {size(photo.originalWidth, photo.originalHeight)}. FogFi scaled it
              down to {size(photo.canvas.width, photo.canvas.height)} to save memory. The download
              has this smaller size.
            </p>
          )}
          {current && (
            <>
              <CompareSlider original={photo.canvas} enhanced={current.canvas} />
              <dl className="stats">
                <div>
                  <dt>Processing time</dt>
                  <dd data-testid="time">{duration(current.milliseconds)}</dd>
                </div>
                <div>
                  <dt>Dimensions</dt>
                  <dd data-testid="dimensions">
                    {size(photo.canvas.width, photo.canvas.height)}
                  </dd>
                </div>
              </dl>
              <div className="actions">
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => download(current.canvas, downloadName(photo.name))}
                >
                  {downloading ? "Creating the PNG…" : "Download PNG"}
                </button>
              </div>
            </>
          )}
        </section>
      )}
    </>
  );
}

/** Saves a canvas as a PNG file. */
function useDownload(onError: (message: string) => void) {
  const [downloading, setDownloading] = useState(false);
  const url = useRef("");
  const open = useRef(false);

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      URL.revokeObjectURL(url.current);
    };
  }, []);

  async function download(canvas: HTMLCanvasElement, name: string) {
    if (downloading) return;
    setDownloading(true);
    try {
      const png = await toPng(canvas);
      if (!open.current) return;
      // Kept until the next download, because the browser may still be reading it.
      URL.revokeObjectURL(url.current);
      url.current = URL.createObjectURL(png);
      const link = document.createElement("a");
      link.href = url.current;
      link.download = name;
      link.click();
    } catch {
      onError("The PNG could not be created. Try a smaller photo.");
    } finally {
      setDownloading(false);
    }
  }
  return { downloading, download };
}

function size(width: number, height: number) {
  return `${width} × ${height} pixels`;
}

function duration(milliseconds: number) {
  return milliseconds < 1000
    ? `${milliseconds.toFixed(0)} ms`
    : `${(milliseconds / 1000).toFixed(1)} s`;
}
