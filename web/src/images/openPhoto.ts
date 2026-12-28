import type { DecodedPhoto } from "./decodeWorker";

export const PHOTO_TYPES = "image/jpeg,image/png,image/webp";

export interface Photo {
  name: string;
  /** The upright photo, scaled down if it was too large. */
  canvas: HTMLCanvasElement;
  /** Size before scaling. */
  originalWidth: number;
  originalHeight: number;
}

/**
 * Reads a photo file. Throws an Error with a message for the user if it cannot.
 * `signal` stops the work when the photo is no longer wanted.
 */
export async function openPhoto(file: File, signal: AbortSignal): Promise<Photo> {
  if (file.size === 0) {
    throw new Error(`“${file.name}” is empty. Choose another photo.`);
  }
  let start: Uint8Array;
  try {
    start = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  } catch {
    throw new Error(`“${file.name}” could not be read. Check that it still exists.`);
  }
  if (!isPhoto(start)) {
    throw new Error(`“${file.name}” is not a JPG, PNG or WebP photo. Choose one of these types.`);
  }

  const { image, originalWidth, originalHeight } = await decode(file, signal);
  if (!image) {
    throw new Error(
      `“${file.name}” could not be opened. It is damaged, or too large for this device.`,
    );
  }
  return { name: file.name, canvas: toCanvas(image), originalWidth, originalHeight };
}

/** Runs decodeWorker.ts once. Ending the worker also frees all its memory. */
function decode(file: File, signal: AbortSignal): Promise<DecodedPhoto> {
  const worker = new Worker(new URL("./decodeWorker.ts", import.meta.url), { type: "module" });
  return new Promise<DecodedPhoto>((resolve, reject) => {
    const stop = () => reject(new Error("Opening the photo was cancelled."));
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    worker.onmessage = ({ data }: MessageEvent<DecodedPhoto>) => resolve(data);
    worker.onerror = () =>
      reject(new Error(`“${file.name}” could not be opened. Reload the page and try again.`));
    worker.postMessage(file);
  }).finally(() => worker.terminate());
}

/**
 * Checks the first bytes, which differ for each image type. The file name and
 * the type reported by the browser say nothing about the real content.
 */
function isPhoto(bytes: Uint8Array): boolean {
  const text = String.fromCharCode(...bytes);
  return (
    text.startsWith("\xff\xd8\xff") || // JPG
    text.startsWith("\x89PNG\r\n\x1a\n") ||
    (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP")
  );
}

export function readPixels(canvas: HTMLCanvasElement): ImageData {
  return getContext(canvas).getImageData(0, 0, canvas.width, canvas.height);
}

export function toCanvas(image: ImageData): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  getContext(canvas).putImageData(image, 0, 0);
  return canvas;
}

/** Frees the pixels at once. Safari otherwise keeps them and runs out of memory. */
export function freeCanvas(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}

export function toPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("The PNG could not be created."))),
      "image/png", // keeps transparency, unlike JPG
    );
  });
}

/** "holiday.jpg" becomes "holiday-fogfi.png", or "holiday-dark-channel.png" for a step. */
export function downloadName(name: string, step = "fogfi"): string {
  const ending = step.toLowerCase().replaceAll(" ", "-");
  return `${name.replace(/\.[^.]*$/, "") || "photo"}-${ending}.png`;
}

function getContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  // Keeps the pixels in normal memory, where reading them is fast.
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This device has too little memory for the photo.");
  return context;
}
