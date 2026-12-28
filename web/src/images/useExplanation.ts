import { useEffect, useState } from "react";
import { FogEngine, type FogSteps } from "../engine/FogEngine";
import type { Settings } from "../settings";
import { freeCanvas, readPixels } from "./openPhoto";

/** Longest side of the explained pictures. Five of them are in memory at once. */
const LONGEST_SIDE = 640;

export interface Explanation {
  photo: HTMLCanvasElement;
  settings: Settings;
  original: ImageData;
  steps: FogSteps;
}

/**
 * Calculates the picture after each step, on a small copy of the photo.
 *
 * Without a photo it does nothing and keeps the last explanation, which can belong to
 * another photo or to older settings: compare its `photo` and `settings`.
 */
export function useExplanation(photo: HTMLCanvasElement | null, settings: Settings) {
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!photo) return;
    let active = true;
    const engine = new FogEngine();
    setFailed(false);
    const explain = async () => {
      const original = smallCopy(photo);
      // The engine takes the pixels away, so it gets its own.
      const input = new ImageData(original.data.slice(), original.width, original.height);
      const steps = await engine.explain(input, settings);
      if (active) setExplanation({ photo, settings, original, steps });
    };
    explain()
      .catch((reason: Error) => {
        if (!active) return;
        console.warn("Explaining the photo failed:", reason);
        setFailed(true);
      })
      .finally(() => engine.dispose());
    return () => {
      active = false;
      engine.dispose();
    };
  }, [photo, settings]);

  return { explanation, failed };
}

function smallCopy(photo: HTMLCanvasElement): ImageData {
  const scale = Math.min(1, LONGEST_SIDE / Math.max(photo.width, photo.height));
  const copy = document.createElement("canvas");
  try {
    copy.width = Math.max(1, Math.round(photo.width * scale));
    copy.height = Math.max(1, Math.round(photo.height * scale));
    const context = copy.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("This device has too little memory.");
    context.imageSmoothingQuality = "high";
    context.drawImage(photo, 0, 0, copy.width, copy.height);
    return readPixels(copy);
  } finally {
    freeCanvas(copy);
  }
}
