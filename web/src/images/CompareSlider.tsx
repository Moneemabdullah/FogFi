import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";

/**
 * Shows two pictures of the same size on top of each other, with a movable
 * border between them: the original on the left, the enhanced one on the right.
 *
 * The control is a normal range input laid over the picture, so mouse, touch,
 * keyboard and screen readers work without extra code.
 */
export function CompareSlider({
  original,
  enhanced,
}: {
  original: HTMLCanvasElement;
  enhanced: HTMLCanvasElement;
}) {
  const [split, setSplit] = useState(50);
  const style = {
    "--split": `${split}%`,
    "--width": `${original.width}px`,
    "--ratio": original.width / original.height,
  } as CSSProperties;

  return (
    <div className="compare" style={style}>
      <div className="compare-labels" aria-hidden="true">
        <span>Original</span>
        <span>Enhanced</span>
      </div>
      <div className="compare-picture">
        <Picture canvas={original} label="Original photo" />
        <Picture canvas={enhanced} label="Enhanced photo" />
        <div className="compare-handle" aria-hidden="true" />
        <input
          type="range"
          min="0"
          max="100"
          value={split}
          aria-label="Compare original and enhanced"
          aria-valuetext={`${split}% original, ${100 - split}% enhanced`}
          onChange={(event) => setSplit(Number(event.target.value))}
        />
      </div>
    </div>
  );
}

/** Puts an existing canvas on the page, which avoids a second copy of its pixels. */
function Picture({ canvas, label }: { canvas: HTMLCanvasElement; label: string }) {
  const holder = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    holder.current?.replaceChildren(canvas);
  }, [canvas]);
  return <div ref={holder} className="compare-layer" role="img" aria-label={label} />;
}
