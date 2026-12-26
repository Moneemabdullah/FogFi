/// <reference lib="webworker" />
// Runs the Rust engine in a second thread, so that the page stays responsive.

import init, { FogSettings, VideoFogRemover } from "../wasm/fogfi_engine";
import { ESTIMATION_SIDE, LIVE_SIDE } from "./modes";
import type { EngineRequest, EngineResponse } from "./protocol";

// Both objects live in WebAssembly memory, so they are created once and reused.
const ready = init().then(() => ({
  engineSettings: new FogSettings(),
  remover: new VideoFogRemover(),
}));

self.onmessage = async ({ data }: MessageEvent<EngineRequest>) => {
  const { id, image, settings, continues, live } = data;
  try {
    const { engineSettings, remover } = await ready;
    engineSettings.omega = settings.omega;
    engineSettings.minTransmission = settings.minTransmission;
    engineSettings.darkKernel = settings.darkKernel;
    engineSettings.guidedRadius = settings.guidedRadius;
    engineSettings.claheClip = settings.clahe ? settings.claheClip : undefined;
    engineSettings.estimationSide = ESTIMATION_SIDE[settings.mode];
    engineSettings.liveSide = live ? LIVE_SIDE : 0;

    // A single image or a new video must not depend on what came before.
    if (!continues) remover.reset();

    const start = performance.now();
    const pixels = remover.process(image.data, image.width, image.height, engineSettings);
    const milliseconds = performance.now() - start;

    const result = new ImageData(
      pixels as Uint8ClampedArray<ArrayBuffer>,
      image.width,
      image.height,
    );
    reply({ id, ok: true, image: result, milliseconds }, [result.data.buffer]);
  } catch (error) {
    reply({ id, ok: false, message: error instanceof Error ? error.message : String(error) });
  }
};

function reply(response: EngineResponse, transfer: Transferable[] = []) {
  self.postMessage(response, transfer);
}
