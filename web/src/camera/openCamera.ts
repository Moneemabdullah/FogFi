/** A problem that is already explained in words the user can act on. */
export class CameraProblem extends Error {}

/**
 * Asks for the camera. The browser shows its permission question the first time.
 *
 * Without `deviceId` it prefers the rear camera of a phone.
 */
export async function openCamera(deviceId?: string): Promise<MediaStream> {
  // Browsers hide the camera completely from pages that are not secure.
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new CameraProblem(
      window.isSecureContext
        ? "This browser cannot use a camera. Update it, or open FogFi in Chrome, Edge, Firefox or Safari."
        : "Browsers allow the camera only on secure pages. Open FogFi with an address that starts with https://, or on this computer with http://localhost.",
    );
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        // "ideal" is a wish: a laptop without a rear camera still works.
        ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: "environment" } }),
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30 },
      },
    });
  } catch (error) {
    throw new CameraProblem(explain(error));
  }
}

/** Switches the camera off, including its light. */
export function stopTracks(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

/** The names come from the browser standard for getUserMedia. */
function explain(error: unknown): string {
  const { name, message } = error instanceof Error ? error : new Error(String(error));
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "FogFi may not use the camera. Allow it with the camera or lock symbol next to the page address, check that your system settings allow the camera for this browser, then press Start again.";
    case "NotFoundError":
      return "No camera was found. Connect a camera, or switch it on, then press Start again.";
    case "NotReadableError":
    case "AbortError":
      return "The camera could not be opened. It is probably used by another program or browser tab. Close that one, then press Start again.";
    case "OverconstrainedError":
      return "The chosen camera is not available or cannot deliver a suitable picture. Press Start again to use any available camera.";
    default:
      return `The camera could not be opened. Reload the page and try again. (${message || name})`;
  }
}
