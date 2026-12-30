import { useEffect, useState } from "react";
import init, { engineVersion } from "../wasm/fogfi_engine";

export function About() {
  const [engine, setEngine] = useState("loading…");

  useEffect(() => {
    init()
      .then(() => setEngine(engineVersion()))
      .catch(() => setEngine("could not be started in this browser"));
  }, []);

  return (
    <>
      <section className="panel">
        <h3>How it works</h3>
        <ol>
          <li>
            <strong>Dark channel:</strong> clear scenes nearly always have something dark
            nearby. Fog brightens it, which shows where the fog is.
          </li>
          <li>
            <strong>Atmospheric light:</strong> the haziest pixels give the colour of the
            fog.
          </li>
          <li>
            <strong>Transmission:</strong> estimates how much of the scene gets through the
            fog at each point.
          </li>
          <li>
            <strong>Guided filter:</strong> aligns that estimate with the outlines in the
            picture.
          </li>
          <li>
            <strong>Reconstruction:</strong> calculates the scene without the fog.
          </li>
          <li>
            <strong>Effects, if you add them:</strong> CLAHE raises the contrast in each part of
            the picture, and sharpening strengthens lines and shapes.
          </li>
        </ol>
        <p>Open a photo and choose “How it works” to see these steps on your own picture.</p>
        <p>FogFi uses classical image processing, not artificial intelligence.</p>
      </section>
      <section className="panel">
        <h3>Limits</h3>
        <ul>
          <li>Detail that is completely hidden by fog cannot be recovered.</li>
          <li>Sunsets, deep blue skies and structured clouds can turn too dark.</li>
          <li>Very dense fog can leave a blue tint and grain.</li>
          <li>Speed depends on your device. Live video may be slow on some phones.</li>
        </ul>
        <p>FogFi improves pictures. Do not rely on it for driving or navigation.</p>
      </section>
      <section className="panel">
        <h3>Privacy</h3>
        <p>
          Images, videos and camera frames stay on your device. The camera works only over
          HTTPS or on localhost, a rule set by browsers.
        </p>
        <p>The example photo is from Unsplash, by way of Wikimedia Commons (CC0).</p>
      </section>
      <p className="muted">
        Engine version: <span data-testid="engine-version">{engine}</span>
      </p>
    </>
  );
}
