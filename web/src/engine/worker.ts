/// <reference lib="webworker" />
// Runs the Rust engine in a second thread, so that the page stays responsive.

import init, { FogSettings, removeFog } from "../wasm/fogfi_engine";
import type { EngineRequest, EngineResponse } from "./protocol";

const ready = init().then(() => new FogSettings());

self.onmessage = async ({ data }: MessageEvent<EngineRequest>) => {
  const { id, image, settings } = data;
  try {
    const engineSettings = await ready;
    engineSettings.omega = settings.omega;
    engineSettings.minTransmission = settings.minTransmission;
    engineSettings.darkKernel = settings.darkKernel;
    engineSettings.guidedRadius = settings.guidedRadius;
    engineSettings.claheClip = settings.clahe ? settings.claheClip : undefined;

    const start = performance.now();
    const pixels = removeFog(image.data, image.width, image.height, engineSettings);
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
