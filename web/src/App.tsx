import { useEffect, useState } from "react";
import init, { engineVersion } from "./wasm/fogfi_engine";

type EngineState =
  | { status: "loading" }
  | { status: "ready"; version: string }
  | { status: "failed"; message: string };

export function App() {
  const [engine, setEngine] = useState<EngineState>({ status: "loading" });

  useEffect(() => {
    // init() downloads and starts the .wasm file. Rust functions can be
    // called only after it has finished.
    init()
      .then(() => setEngine({ status: "ready", version: engineVersion() }))
      .catch((error: unknown) =>
        setEngine({ status: "failed", message: String(error) }),
      );
  }, []);

  return (
    <main>
      <h1>FogFi</h1>
      <p className="subtitle">Real-Time Fog Removal System</p>
      <p className={`engine ${engine.status}`} role="status">
        {engine.status === "loading" && "Loading the Rust engine…"}
        {engine.status === "ready" && `Rust engine ${engine.version} is running`}
        {engine.status === "failed" &&
          `The Rust engine could not start: ${engine.message}`}
      </p>
    </main>
  );
}
