import { useMemo } from "react";
import { measure, type Measures } from "./measure";
import "./Measurements.css";

/** Neighbouring brightness values share a bar, because 256 bars are too thin to see. */
const BARS = 64;
const VALUES = 256 / BARS;
const HEIGHT = 100;

const ROWS = [
  { key: "contrast", name: "Contrast", help: "How far apart dark and bright areas are" },
  { key: "sharpness", name: "Sharpness", help: "How much neighbouring pixels differ" },
  { key: "entropy", name: "Detail (entropy)", help: "How many brightness levels are in real use" },
] as const;

/** Compares a photo with its result in numbers. */
export function Measurements({
  original,
  enhanced,
}: {
  original: ImageData;
  enhanced: ImageData;
}) {
  const before = useMemo(() => measure(original), [original]);
  const after = useMemo(() => measure(enhanced), [enhanced]);

  const barsBefore = toBars(before);
  const barsAfter = toBars(after);
  const all = [...barsBefore, ...barsAfter];
  const top = scaleTop(all);

  return (
    <div className="measure">
      <div className="measure-charts">
        <Histogram name="Original" bars={barsBefore} top={top} />
        <Histogram name="Enhanced" bars={barsAfter} top={top} />
      </div>
      <p className="muted measure-small">
        A taller bar means more pixels of that brightness. Both charts have the same scale.
        {Math.max(...all) > top && " The tallest bars are cut off at the top."}
      </p>

      <table className="measure-table">
        <thead>
          <tr>
            <th scope="col">Measure</th>
            <th scope="col">Original</th>
            <th scope="col">Enhanced</th>
            <th scope="col">Change</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map(({ key, name, help }) => (
            <tr key={key}>
              <th scope="row">
                {name}
                <small>{help}</small>
              </th>
              <td data-testid={`${key}-before`}>{before[key].toFixed(1)}</td>
              <td data-testid={`${key}-after`}>{after[key].toFixed(1)}</td>
              <td data-testid={`${key}-change`}>{change(before[key], after[key])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted measure-small">
        Higher numbers mean more contrast and detail, not automatically a better picture. Noise
        raises them too.
      </p>
    </div>
  );
}

function Histogram({ name, bars, top }: { name: string; bars: number[]; top: number }) {
  const heights = bars.map((share) => Math.min(1, share / top) * HEIGHT);
  const outline = heights.map((height) => `V${HEIGHT - height}h1`).join("");
  return (
    <figure className="measure-chart">
      <figcaption>{name}</figcaption>
      <svg
        viewBox={`0 0 ${BARS} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`Brightness histogram, ${name.toLowerCase()} photo. ${summary(bars)}`}
      >
        <path className="measure-bars" d={`M0 ${HEIGHT}${outline}V${HEIGHT}Z`} />
        {/* Invisible full-height bars, so that even a short bar is easy to point at. */}
        {bars.map((share, i) => (
          <rect key={i} className="measure-hover" x={i} width={1} height={HEIGHT}>
            <title>{`Brightness ${range(i)}: ${percent(share)} of the pixels`}</title>
          </rect>
        ))}
      </svg>
      <div className="measure-axis muted" aria-hidden="true">
        <span>Dark</span>
        <span>Bright</span>
      </div>
    </figure>
  );
}

/** The share of all pixels in each bar, from 0 to 1. */
function toBars({ histogram }: Measures) {
  const total = histogram.reduce((sum, pixels) => sum + pixels, 0);
  const bars = new Array<number>(BARS).fill(0);
  histogram.forEach((pixels, value) => (bars[Math.floor(value / VALUES)] += pixels / total));
  return bars;
}

/**
 * The share at the top of both charts. One huge bar, such as a white border,
 * would make all others invisible, so bars far above the fifth tallest are cut off.
 */
function scaleTop(shares: number[]) {
  const sorted = [...shares].sort((a, b) => b - a);
  return Math.min(sorted[0], sorted[4] * 2.5) || sorted[0];
}

/** For screen readers: where the middle 90 % of the pixels are. */
function summary(bars: number[]) {
  let sum = 0;
  const running = bars.map((share) => (sum += share));
  const from = running.findIndex((share) => share >= 0.05);
  const to = running.findIndex((share) => share >= 0.95 - 1e-9);
  return `Most pixels have a brightness from ${from * VALUES} to ${(to + 1) * VALUES - 1}, on a scale from 0 to 255.`;
}

function range(bar: number) {
  return `${bar * VALUES}–${(bar + 1) * VALUES - 1}`;
}

function percent(share: number) {
  return `${(share * 100).toFixed(1)} %`;
}

/** The change in percent. A rise from 0 has no percentage. */
function change(before: number, after: number) {
  if (before === 0) return after === 0 ? "0 %" : "–";
  const value = Math.round((after / before - 1) * 100);
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value)} %`;
}
