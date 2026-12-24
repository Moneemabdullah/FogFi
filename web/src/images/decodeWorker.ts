/// <reference lib="webworker" />
// Decodes a photo and scales it down in a second thread. Scaling a 48 megapixel
// photo would otherwise freeze the page for half a second, longer on a phone.

import { fitPhoto } from "./photoSize";

/** What the worker sends back. `image` is missing if the photo is unusable. */
export interface DecodedPhoto {
  image?: ImageData;
  originalWidth: number;
  originalHeight: number;
}

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  let photo: DecodedPhoto = { originalWidth: 0, originalHeight: 0 };
  try {
    photo = await decode(file);
  } catch {
    // Damaged, or not enough memory. The browser does not say which.
  }
  self.postMessage(photo, photo.image ? [photo.image.data.buffer] : []);
};

async function decode(file: File): Promise<DecodedPhoto> {
  // "from-image" turns photos upright that a phone stored sideways (EXIF).
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const { width: originalWidth, height: originalHeight } = bitmap;
  const { width, height } = fitPhoto(originalWidth, originalHeight);
  const context = new OffscreenCanvas(width, height).getContext("2d", {
    willReadFrequently: true, // keeps the pixels in memory that is fast to read
  })!;
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return { image: context.getImageData(0, 0, width, height), originalWidth, originalHeight };
}
