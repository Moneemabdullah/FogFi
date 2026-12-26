import { useRef, useState } from "react";
import { useFileDrop } from "../files";
import { Compare } from "../images/CompareSlider";
import { PHOTO_TYPES } from "../images/openPhoto";

const USES = [
  {
    title: "Photos",
    text: "Open a JPG, PNG or WebP, compare before and after, and save a PNG.",
  },
  {
    title: "Videos",
    text: "Clear every frame and save an MP4 or WebM, in most browsers with sound.",
  },
  {
    title: "Live camera",
    text: "See through fog as it happens, with a webcam or phone camera.",
  },
];

/** The first screen: one place for every file, and the camera. */
export function StartPage({
  open,
  openCamera,
}: {
  open: (file: File) => void;
  openCamera: () => void;
}) {
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const dragging = useFileDrop((files) => {
    if (files.length === 1) open(files[0]);
    else setError("Drop one photo or video at a time.");
  });

  async function openExample() {
    try {
      const response = await fetch("/example.jpg");
      if (!response.ok) throw new Error(response.statusText);
      open(new File([await response.blob()], "example.jpg", { type: "image/jpeg" }));
    } catch {
      setError("The example could not be loaded. Check your connection, or choose your own photo.");
    }
  }

  return (
    <div className="start">
      <div className="start-text">
        <h1>
          Remove fog from photos, videos and your <mark>live camera</mark>
        </h1>
        <p className="muted">Free and private: your pictures never leave this device.</p>
      </div>

      <div className="start-picture">
        <Compare
          fill
          width={960}
          height={720}
          before={<img className="compare-layer" src="/example.jpg" alt="Mountains in haze" />}
          after={
            <img
              className="compare-layer"
              src="/example-clear.jpg"
              alt="The same mountains after FogFi removed the haze"
            />
          }
        />
        <button type="button" onClick={openExample}>
          Try this example
        </button>
      </div>

      <div className={`drop-zone panel${dragging ? " over" : ""}`}>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="primary large" onClick={() => input.current?.click()}>
          Choose a photo or video
        </button>
        <button type="button" className="accent large" onClick={openCamera}>
          Live camera
        </button>
        <input
          ref={input}
          type="file"
          hidden
          accept={`${PHOTO_TYPES},video/*,.mkv,.mov`}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) open(file);
          }}
        />
        <p className="muted drop-hint">or drop a file anywhere on this page</p>
      </div>

      <ul className="uses" aria-label="What you can clear">
        {USES.map(({ title, text }) => (
          <li key={title}>
            <h2>{title}</h2>
            <p className="muted">{text}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
