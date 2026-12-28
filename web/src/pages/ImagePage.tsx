import { useEffect, useId, useMemo, useRef, useState } from "react";
import { FogEngine } from "../engine/FogEngine";
import { isVideo, useFileDrop, type ScreenProps } from "../files";
import { CompareSlider } from "../images/CompareSlider";
import { HowItWorks } from "../images/HowItWorks";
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
import { useExplanation } from "../images/useExplanation";
import { RANGES, useSettings } from "../settings";
import "./ImagePage.css";

interface Result {
  photo: Photo;
  canvas: HTMLCanvasElement;
  milliseconds: number;
  strength: number;
}

/** What can be compared with the original: the result, or a step on the way to it. */
const VIEWS = [
  { step: null, name: "Final result", hint: "The photo without fog." },
  { step: "darkChannel", name: "Dark channel", hint: "Bright means much fog." },
  { step: "roughTransmission", name: "Rough fog map", hint: "Dark means dense fog." },
  {
    step: "transmission",
    name: "Smoothed fog map",
    hint: "Dark means dense fog. The map follows the edges in the photo.",
  },
  { step: "clear", name: "Fog removed", hint: "Before the contrast is raised." },
] as const;

/**
 * The last good file, so that the photo is still there after a visit to the
 * Settings page. A File is only a reference: it keeps no pixels in memory.
 */
let lastFile: File | null = null;

/** Waits this long, in milliseconds, for a slider to stop before starting again. */
const SLIDER_PAUSE = 150;

export function ImagePage({ incoming, open }: ScreenProps) {
  const { settings, update } = useSettings();
  const [file, setFile] = useState(incoming instanceof File ? incoming : lastFile);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [opening, setOpening] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  const [explaining, setExplaining] = useState(false);
  const [chosenView, setChosenView] = useState<(typeof VIEWS)[number]>(VIEWS[0]);
  const strengthId = useId();
  const input = useRef<HTMLInputElement>(null);
  const started = useRef<Photo | null>(null); // the photo of the latest run
  const { downloading, download } = useDownload(setError);

  // A result belongs to one photo. Do not show it with the next one.
  const current = result && result.photo === photo ? result : null;
  const busy = opening || removing;

  // Without CLAHE, the picture without fog is already the final result.
  const views = VIEWS.filter(({ step }) => step !== "clear" || settings.clahe);
  const view = views.includes(chosenView) ? chosenView : VIEWS[0];
  const { explanation, failed } = useExplanation(
    view.step && current && !busy ? current.photo.canvas : null,
    settings,
  );
  const steps = explanation?.photo === photo?.canvas ? explanation?.steps : undefined;
  const stepImage = view.step && steps ? steps[view.step] : null;
  const stepCanvas = useMemo(() => stepImage && toCanvas(stepImage), [stepImage]);
  const preparing =
    !!view.step && !!current && !failed && !(steps && explanation?.settings === settings);

  // Until the engine has chosen, the slider stays where it was.
  const strength = settings.autoStrength ? (current?.strength ?? settings.omega) : settings.omega;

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
    const pause = started.current === photo ? SLIDER_PAUSE : 0;
    started.current = photo;
    let engine: FogEngine | null = null;
    // One engine per run: WebAssembly memory never shrinks, so an idle engine
    // would keep hundreds of megabytes after a large photo.
    const removeFog = async () => {
      await new Promise((resolve) => setTimeout(resolve, pause));
      if (!active) return;
      engine = new FogEngine();
      const { image, ...numbers } = await engine.process(readPixels(photo.canvas), settings);
      if (active) setResult({ photo, canvas: toCanvas(image), ...numbers });
    };
    removeFog()
      .catch((reason: Error) => {
        if (!active) return;
        console.warn("Fog removal failed:", reason);
        setResult(null);
        setError("The fog could not be removed. Choose the photo again, or try a smaller one.");
      })
      .finally(() => {
        engine?.dispose();
        if (active) setRemoving(false);
      });
    return () => {
      active = false;
      engine?.dispose(); // stops outdated work at once
    };
  }, [photo, settings]);

  // Free the pixels when a picture is replaced or the screen closes.
  useEffect(() => () => void (photo && freeCanvas(photo.canvas)), [photo]);
  useEffect(() => () => void (result && freeCanvas(result.canvas)), [result]);

  useEffect(() => () => void (stepCanvas && freeCanvas(stepCanvas)), [stepCanvas]);

  const dragging = useFileDrop((files) => {
    if (files.length !== 1) setError("Drop one JPG, PNG or WebP photo from your device.");
    else if (isVideo(files[0])) open(files[0]);
    else setFile(files[0]);
  });

  const status = opening ? "Opening the photo…" : removing ? "Removing fog…" : preparing ? "Preparing the view…" : current ? "Done." : "";
  const scaled = photo && photo.originalWidth !== photo.canvas.width;

  return (
    <div className={photo ? "workspace" : "workspace empty"}>
      <h1 className={photo ? "hidden-title" : ""}>Image</h1>

      {photo && (
        <div className="viewer">
          <div className="picture">
            {current ? (
              <CompareSlider
                original={photo.canvas}
                enhanced={stepCanvas ?? current.canvas}
                label={stepCanvas ? view.name : undefined}
              />
            ) : (
              <p className="muted">{busy && "One moment…"}</p>
            )}
          </div>
          {current && (
            <fieldset className="views">
              <legend className="hidden-title">Show</legend>
              {views.map((option) => (
                <label key={option.name}>
                  <input
                    type="radio"
                    name="view"
                    checked={option === view}
                    onChange={() => setChosenView(option)}
                  />
                  {option.name}
                </label>
              ))}
              <p className="muted">{view.hint}</p>
            </fieldset>
          )}
        </div>
      )}

      <div className="controls" aria-busy={busy || preparing}>
        {photo && <h2 className="file-name">{photo.name}</h2>}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {view.step && failed && (
          <p className="notice error" role="alert">
            This step could not be shown. Choose “Final result” and try again.
          </p>
        )}
        {/* Always on the page, because screen readers only announce changes. */}
        <div className="progress muted" role="status">
          {status}
          {/* Without a value, the bar moves to show that the work is not finished. */}
          {(busy || preparing) && <progress aria-label="Progress" />}
        </div>

        {photo && (
          <fieldset>
            <legend className="hidden-title">Adjust</legend>
            <div className="field strength">
              <label htmlFor={strengthId}>Strength</label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={settings.autoStrength}
                  // Switched off, it keeps the strength that was chosen, as a start.
                  onChange={(event) =>
                    update({ autoStrength: event.target.checked, omega: toStep(strength) })
                  }
                />
                Automatic
              </label>
              <span>{Math.round(strength * 100)} %</span>
              <input
                id={strengthId}
                type="range"
                {...RANGES.omega}
                value={strength}
                onChange={(event) =>
                  update({ autoStrength: false, omega: Number(event.target.value) })
                }
              />
            </div>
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
        )}

        {scaled && (
          <p className="muted">
            This photo has {size(photo.originalWidth, photo.originalHeight)}. The result is
            smaller, to save memory.
          </p>
        )}
        {photo && current && (
          <>
            <dl className="stats">
              <div>
                <dt>Processing time</dt>
                <dd data-testid="time">{duration(current.milliseconds)}</dd>
              </div>
              <div>
                <dt>Dimensions</dt>
                <dd data-testid="dimensions">{size(photo.canvas.width, photo.canvas.height)}</dd>
              </div>
            </dl>
            <button type="button" className="explain" onClick={() => setExplaining(true)}>
              How it works
            </button>
            <button
              type="button"
              className="primary half"
              disabled={busy || preparing}
              onClick={() =>
                stepCanvas
                  ? download(stepCanvas, downloadName(photo.name, view.name))
                  : download(current.canvas, downloadName(photo.name))
              }
            >
              {downloading ? "Creating the PNG…" : "Download PNG"}
            </button>
          </>
        )}

        <section
          className={`drop-zone${photo ? " half" : " panel"}${dragging ? " over" : ""}`}
          aria-label="Choose a photo"
        >
          <button
            type="button"
            className={photo ? "" : "primary large"}
            onClick={() => input.current?.click()}
          >
            {photo ? "New photo" : "Choose a photo"}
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
          <p className="muted drop-hint">or drop a JPG, PNG or WebP</p>
        </section>
      </div>
      {photo && explaining && (
        <HowItWorks photo={photo.canvas} onClose={() => setExplaining(false)} />
      )}
    </div>
  );
}

/** The nearest value that the slider can show. */
function toStep(strength: number) {
  const steps = Math.round(1 / RANGES.omega.step);
  return Math.round(strength * steps) / steps;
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
