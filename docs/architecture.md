# Architecture

FogFi is a static website. There is no server program: the browser downloads the
app once, and all processing then happens on the device.

## Overview

```mermaid
flowchart TD
    subgraph page [Page: main thread]
        S["Screens<br/>src/pages"]
        I["src/images"]
        V["src/video"]
        C["src/camera"]
        E["FogEngine.ts"]
        S --> I & V & C --> E
    end
    subgraph worker [Web Worker: second thread]
        W["worker.ts"] --> J["wasm.rs<br/>JavaScript interface"]
        J --> P["pipeline.rs<br/>and the algorithms"]
    end
    E -- "pixels + settings" --> W
    W -- "pixels + time" --> E
```

Dependencies point one way. The Rust engine receives pixels and returns pixels. It
knows nothing about React, files, videos or cameras, so it can be tested alone.

## The engine: `rust-engine/src`

| File | Responsibility |
|---|---|
| `pipeline.rs` | Settings (`FogParams`) and the order of the steps; keeps the fog colour steady in videos |
| `dark_channel.rs`, `atmospheric_light.rs`, `transmission.rs` | Estimate the fog |
| `sky.rs` | Finds sky, snow and white walls, which are not fog |
| `strength.rs` | Chooses the strength from the amount of fog, if it is automatic |
| `guided_filter.rs` | Aligns the estimate with the edges in the picture |
| `reconstruction.rs` | Calculates the picture without fog |
| `clahe.rs` | Raises the contrast |
| `detail.rs` | Reduces noise and sharpens faint shapes |
| `image.rs` | Image types, smaller copies, rounding |
| `errors.rs` | Every error, with a readable message |
| `wasm.rs` | Translates between JavaScript and Rust. No image processing |

[algorithm.md](algorithm.md) explains the steps.

## The page: `web/src`

| Folder or file | Responsibility |
|---|---|
| `App.tsx` | Header, choice of the screen, shared settings |
| `SidePanel.tsx` | Settings and About, open beside the current screen so that no work is lost |
| `files.ts` | Recognizes videos and accepts dropped files on every screen |
| `settings.ts` | All settings, their limits, saving them in the browser |
| `engine/` | Runs the engine in a Web Worker; `modes.ts` defines Fast, Balanced and Quality |
| `images/` | Opens photos, limits their size, before/after slider, the explanation of every step, histograms and measurements |
| `video/` | Reads, processes and writes video files |
| `camera/` | Opens the camera, limits the frame rate, measures the speed |
| `pages/` | One file for each screen |

Each screen is a grid that fills the window: the picture takes the free space, and the
controls are beside it, or below it on a phone. The layout is in `styles.css`.

`web/index.html` also contains the text of the start screen, the link preview and data for
search engines, which can read them without running the app. `public/robots.txt` and
`public/sitemap.xml` belong to it. If the website's address changes, change all three.

`web/pwa/` holds the service worker, which makes the app work offline.

## Why a Web Worker?

A page has one main thread. It draws the screen and reacts to clicks. A long
calculation there would freeze both. The worker is a second thread, so buttons keep
working while the engine is busy.

The pixels are moved to the worker, not copied: the sender can no longer use them,
but moving costs almost no time.

## Memory stays limited

- **Camera:** a frame that arrives while the engine is busy is skipped, never queued.
- **Video:** the next frame is decoded only when the engine and the encoder are ready.
  The result is written to the browser's disk storage, where available.
- **Photos:** larger than 8 million pixels are scaled down. In Quality mode the
  engine needs about 52 bytes of memory for each pixel.
- **How it works:** returns a picture for every step, so it uses a copy of the photo with at
  most 640 pixels on the longest side.
- WebAssembly memory can grow but never shrink. Therefore the image screen ends its
  worker after every photo.

## Saving a video

```mermaid
flowchart LR
    F[Video file] --> D{WebCodecs<br/>available?}
    D -- yes --> X["exact.ts<br/>every frame, with sound"]
    D -- no --> R["recorded.ts<br/>records in real time,<br/>without sound"]
    X --> O[MP4 or WebM]
    R --> O
```

Before the start, FogFi checks what this browser can read and write, and the screen
shows the format, the size and whether the sound is kept.

## Building

`wasm-pack` compiles the engine to `web/src/wasm/`. Vite then bundles the page, and
`web/pwa/plugin.ts` writes the list of files for offline use. The result in
`web/dist/` consists of plain files that any web server can deliver.
