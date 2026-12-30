/// <reference lib="webworker" />
// Runs the Rust engine in a second thread, so that the page stays responsive.

import init, { FogSettings, VideoFogRemover, explainFog } from "../wasm/fogfi_engine";
import { ESTIMATION_SIDE, LIVE_SIDE } from "./modes";
import type { EngineRequest, EngineResponse, FogSteps } from "./protocol";

// Both objects live in WebAssembly memory, so they are created once and reused.
const ready = init().then(() => ({
  engineSettings: new FogSettings(),
  remover: new VideoFogRemover(),
}));

self.onmessage = async ({ data }: MessageEvent<EngineRequest>) => {
  const { id, image, settings } = data;
  try {
    const { engineSettings, remover } = await ready;
    engineSettings.omega = settings.omega;
    engineSettings.autoStrength = settings.autoStrength;
    engineSettings.minTransmission = settings.minTransmission;
    engineSettings.darkKernel = settings.darkKernel;
    engineSettings.guidedRadius = settings.guidedRadius;
    engineSettings.claheClip = settings.contrast ? settings.claheClip : undefined;
    engineSettings.sharpen = settings.sharpen;
    engineSettings.estimationSide = ESTIMATION_SIDE[settings.mode];
    engineSettings.liveSide = data.kind === "remove" && data.live ? LIVE_SIDE : 0;

    if (data.kind === "explain") {
      const steps = explain(image, engineSettings);
      const pictures = Object.values(steps).filter((value) => value instanceof ImageData);
      return reply({ id, ok: true, result: steps }, pictures.map((picture) => picture.data.buffer));
    }

    // A single image or a new video must not depend on what came before.
    if (!data.continues) remover.reset();

    const start = performance.now();
    const pixels = remover.process(image.data, image.width, image.height, engineSettings);
    const milliseconds = performance.now() - start;

    const result = picture(pixels, image);
    const strength = remover.strength ?? settings.omega;
    reply({ id, ok: true, result: { image: result, milliseconds, strength } }, [
      result.data.buffer,
    ]);
  } catch (error) {
    reply({ id, ok: false, message: error instanceof Error ? error.message : String(error) });
  }
};

function picture(pixels: Uint8ClampedArray, { width, height }: ImageData) {
  return new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, width, height);
}

function explain(image: ImageData, engineSettings: FogSettings): FogSteps {
  const steps = explainFog(image.data, image.width, image.height, engineSettings);
  try {
    const [red, green, blue] = steps.light;
    return {
      darkChannel: picture(steps.darkChannel, image),
      roughTransmission: picture(steps.roughTransmission, image),
      transmission: picture(steps.transmission, image),
      clear: picture(steps.clear, image),
      enhanced: picture(steps.enhanced, image),
      light: [red, green, blue],
      strength: steps.strength,
    };
  } finally {
    steps.free(); // it lives in WebAssembly memory
  }
}

function reply(response: EngineResponse, transfer: Transferable[] = []) {
  self.postMessage(response, transfer);
}
