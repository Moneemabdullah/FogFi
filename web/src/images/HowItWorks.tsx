import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useSettings, type Settings } from "../settings";
import { Measurements } from "./Measurements";
import { freeCanvas } from "./openPhoto";
import { useExplanation, type Explanation } from "./useExplanation";
import "./HowItWorks.css";

/** Explains the fog removal with the user's own photo. */
export function HowItWorks({
  photo,
  onClose,
}: {
  photo: HTMLCanvasElement;
  onClose: () => void;
}) {
  const { settings } = useSettings();
  const { explanation, failed } = useExplanation(photo, settings);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const pressedOutside = useRef(false);

  useEffect(() => {
    const element = dialog.current;
    const before = document.activeElement;
    element?.showModal();
    heading.current?.focus();
    return () => {
      element?.close();
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  const working = !explanation && !failed;

  // At the end of the page, so that the styles of the screen do not reach it.
  return createPortal(
    <dialog
      ref={dialog}
      className="how-dialog"
      aria-labelledby="how-title"
      // Escape closes the dialog without asking React.
      onClose={() => {
        if (dialog.current?.open === false) onClose();
      }}
      onKeyDown={(event) => {
        // Settings may be open behind the dialog and must stay open.
        if (event.key === "Escape") event.stopPropagation();
      }}
      // Both ends of the click count, so that selecting text never closes the dialog.
      onPointerDown={(event) => {
        pressedOutside.current = isOutside(event);
      }}
      onClick={(event) => {
        if (pressedOutside.current && isOutside(event)) onClose();
      }}
    >
      {/* Takes the focus after a click on text, so that keys still reach the dialog. */}
      <div className="how-content" tabIndex={-1}>
        <div className="how-top">
          <h2 id="how-title" ref={heading} tabIndex={-1}>
            How it works
          </h2>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>

        <section className="how-section" aria-labelledby="how-steps">
          <h3 id="how-steps">Step by step</h3>
          <p>
            Fog dims the light that comes from objects and adds its own grey light. FogFi
            estimates how much fog there is in every part of the photo, and then calculates the
            clear picture.
          </p>
          <Formula />
          {failed && (
            <p className="notice error" role="alert">
              The steps could not be shown for this photo. Close this window and try again.
            </p>
          )}
          <div className={working ? "how-status muted" : "hidden-title"} role="status">
            {working ? "Calculating the steps for your photo…" : explanation ? "Done." : ""}
            {working && <progress aria-label="Progress" />}
          </div>
          {explanation && (
            <>
              <p>
                <strong>Strength used: {Math.round(explanation.steps.strength * 100)} %</strong>
                {settings.autoStrength && ", chosen automatically"}. Below 100 %, a little fog
                stays on purpose, because distant objects look unnatural without any.
              </p>
              <Steps original={explanation.original} steps={explanation.steps} effects={settings} />
            </>
          )}
        </section>

        {explanation && (
          <section className="how-section" aria-labelledby="how-numbers">
            <h3 id="how-numbers">Before and after in numbers</h3>
            <Measurements original={explanation.original} enhanced={explanation.steps.enhanced} />
          </section>
        )}
      </div>
    </dialog>,
    document.body,
  );
}

function Formula() {
  return (
    <div className="how-formula">
      <p>
        <strong>I = J·t + A·(1 − t)</strong>
      </p>
      <dl>
        <div>
          <dt>I</dt>
          <dd>the foggy photo</dd>
        </div>
        <div>
          <dt>J</dt>
          <dd>the clear picture that we want</dd>
        </div>
        <div>
          <dt>A</dt>
          <dd>the colour of the fog</dd>
        </div>
        <div>
          <dt>t</dt>
          <dd>how much light passes the fog: 1 = no fog, 0 = only fog</dd>
        </div>
      </dl>
    </div>
  );
}

function Steps({
  original,
  steps,
  effects: { contrast, sharpen },
}: Pick<Explanation, "original" | "steps"> & {
  effects: Pick<Settings, "contrast" | "sharpen">;
}) {
  const [red, green, blue] = steps.light.map(Math.round);
  return (
    <ol className="how-steps">
      <Step number={1} title="Original" picture={original}>
        Your photo, in a small copy. This is I in the formula.
      </Step>
      <Step number={2} title="Dark channel" picture={steps.darkChannel}>
        The darkest red, green or blue value near each pixel. Bright means much fog, dark means
        little fog, because clear areas nearly always contain something dark.
      </Step>
      <Step
        number={3}
        title="Fog colour"
        picture={
          <div
            className="how-picture how-swatch"
            role="img"
            aria-label="Fog colour"
            style={{
              aspectRatio: `${original.width} / ${original.height}`,
              background: `rgb(${red} ${green} ${blue})`,
            }}
          />
        }
      >
        The average colour of the foggiest pixels. This is A in the formula:{" "}
        <span className="how-rgb">
          RGB {red}, {green}, {blue}
        </span>
      </Step>
      <Step number={4} title="Rough fog map" picture={steps.roughTransmission}>
        How much light passes the fog. Bright means little fog, dark means dense fog. The map is
        still blocky.
      </Step>
      <Step number={5} title="Smoothed fog map" picture={steps.transmission}>
        The same map, now following the edges in the photo. This is t in the formula. Bright means
        little fog or protected sky, dark means dense fog.
      </Step>
      <Step number={6} title="Fog removed" picture={steps.clear}>
        The formula is solved for J, the clear picture. Very dark parts of the map are limited, to
        keep noise low.
      </Step>
      {(contrast || sharpen) && (
        <Step number={7} title="Final result" picture={steps.enhanced}>
          With the effects that you added.
          {contrast && " The contrast is raised in small areas, but not in smooth sky."}
          {sharpen && " Lines and shapes are strengthened where the fog was."}
        </Step>
      )}
    </ol>
  );
}

function Step({
  number,
  title,
  picture,
  children,
}: {
  number: number;
  title: string;
  picture: ImageData | ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="how-step">
      {picture instanceof ImageData ? <Picture image={picture} label={title} /> : picture}
      <h4>
        {/* The list already tells screen readers the number. */}
        <span className="how-number" aria-hidden="true">
          {number}
        </span>
        {title}
      </h4>
      <p>{children}</p>
    </li>
  );
}

function Picture({ image, label }: { image: ImageData; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    element.width = image.width;
    element.height = image.height;
    element.getContext("2d")?.putImageData(image, 0, 0);
    return () => freeCanvas(element);
  }, [image]);
  return <canvas ref={canvas} className="how-picture" role="img" aria-label={label} />;
}

/** True on the dimmed page around the dialog, which belongs to the dialog element. */
function isOutside(event: MouseEvent<HTMLDialogElement>): boolean {
  if (event.target !== event.currentTarget) return false;
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  const { clientX: x, clientY: y } = event;
  return x < left || x > right || y < top || y > bottom;
}
