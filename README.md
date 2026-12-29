# FogFi

[![CI](https://github.com/Moneemabdullah/FogFi/actions/workflows/ci.yml/badge.svg)](https://github.com/Moneemabdullah/FogFi/actions/workflows/ci.yml)

**Real-Time Fog Removal System.** A lightweight web app that removes fog, haze
and mist from images, videos and the live camera.

**Try it: https://fogfi.vercel.app**

Everything runs in the browser: a Rust engine compiled to WebAssembly does the
image processing, so pictures never leave the user's device and nothing has to
be installed. It uses classical image processing, not neural networks.

## Features

- **One start screen:** choose or drop any photo or video, or start the camera
- **Image:** open a JPG, PNG or WebP, compare before and after, save as PNG
- **How it works:** compare the photo with every step, save the pictures, and see
  histograms and measured contrast, sharpness and detail
- **Video:** clear a whole video with pause and stop, keep the sound, save as MP4 or WebM
- **Live camera:** webcam or phone camera, with the measured speed
- **Settings:** Fast, Balanced and Quality mode, automatic or manual strength, contrast and more
- **Offline:** can be installed and works without a network connection

Known limits: very dense fog can take on a blue tint and look grainy, sunsets and
deep blue skies can turn too dark, and the fog colour is less accurate if no distant
haze is visible. It has not been tried on phones or in Safari yet. Do not rely on it for driving.

## Run it

You need Rust (rustup), wasm-pack and Node.js: see [docs/setup.md](docs/setup.md).

```bash
cd web
npm install     # once
npm run dev     # then open the address it prints
```

**About** in the header shows the version of the Rust engine if everything works.

Or with Docker, without installing the tools: `docker compose up --build`, then open
http://localhost:8080. See [docs/docker.md](docs/docker.md).

The camera works only on `localhost` or over HTTPS, a rule set by browsers. On a phone,
use the website, or see [docs/docker.md](docs/docker.md).

## Documentation

| Document | Content |
|---|---|
| [CONTRIBUTING.md](CONTRIBUTING.md) | Start here as a team member |
| [AGENTS.md](AGENTS.md) | Rules for coding agents |
| [docs/setup.md](docs/setup.md) | Installing the tools |
| [docs/algorithm.md](docs/algorithm.md) | How the fog is removed |
| [docs/architecture.md](docs/architecture.md) | How the program is built |
| [docs/performance.md](docs/performance.md) | Measured speed and memory |
| [docs/testing.md](docs/testing.md) | Tests, and what is not tested |
| [docs/docker.md](docs/docker.md) | Docker, updates and phones |
| [docs/deployment.md](docs/deployment.md) | Publishing the website |

## Structure

| Folder | Content |
|---|---|
| `rust-engine/` | Fog-removal algorithms in Rust. Knows nothing about React |
| `web/` | The page: React, TypeScript, Vite |
| `web/src/wasm/` | Generated from `rust-engine/`. Never edit it by hand |

```mermaid
flowchart LR
    R[rust-engine/src/*.rs] -->|wasm-pack| W[web/src/wasm/<br/>.wasm + .js + .d.ts]
    W --> V[Vite]
    T[web/src/*.tsx] --> V
    V --> B[Browser]
```

The app needs Chrome 111, Firefox 114, Safari 16.4 or newer. The engine uses
WebAssembly SIMD. `rust-engine/.cargo/config.toml` turns it on for every build, so copy that hidden
folder along with the code. A `RUSTFLAGS` environment variable would switch it off.

## Commands

| Task | Folder | Command |
|---|---|---|
| Develop | `web` | `npm run dev` |
| Rebuild only the engine | `web` | `npm run wasm` |
| Production build | `web` | `npm run build` |
| View the production build | `web` | `npm run preview` |
| Test the engine | `rust-engine` | `cargo test` |
| Test the engine from JavaScript | `web` | `npm test` |
| Check the picture quality | `web` | `npm run quality` |
| Measure the engine's speed | `web` | `npm run bench`, or `npm run bench -- --chrome` |
| Test the screens (needs Google Chrome) | `web` | `npm run test:e2e` |
| Run one test | `rust-engine` | `cargo test fast_version` |
| Run the tests in Docker | project folder | `docker compose run --rm --build test` |
| Lint and format | `rust-engine` | `cargo clippy --all-targets` and `cargo fmt` |

After changing Rust code while `npm run dev` is running, run `npm run wasm` in a
second terminal. The page then reloads.

## Licence

FogFi is free to use, change and share under the [MIT licence](LICENSE). Keep the
copyright notice when you copy the code.

## Third-party software

The app contains React (MIT) and [Mediabunny](https://mediabunny.dev) (MPL-2.0,
unmodified), which reads and writes video files. They keep their own licences. The
example photo is from Unsplash, by way of Wikimedia Commons (CC0).
