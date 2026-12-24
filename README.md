# FogFi

**Real-Time Fog Removal System.** A lightweight web app that removes fog, haze
and mist from images, videos and the live camera.

Everything runs in the browser: a Rust engine compiled to WebAssembly does the
image processing, so pictures never leave the user's device and nothing has to
be installed. It uses classical image processing, not neural networks.

## Status

**Phase 7 of 13 is done.** The app has its navigation, settings and a Web Worker
that runs the engine. The image, video and camera screens come next.

Known limits: very dense fog can take on a blue tint and look grainy, skies can
turn too dark, and the fog colour is less accurate if no distant haze is visible.

## Run it

You need Rust (rustup), wasm-pack and Node.js: see [docs/setup.md](docs/setup.md).

```bash
cd web
npm install     # once
npm run dev     # then open the address it prints
```

The About page shows the version of the Rust engine if everything works.

Or with Docker, without installing the tools: `docker compose up --build`, then open
http://localhost:8080. See [docs/docker.md](docs/docker.md).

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

## Speed

The engine has one thread and works in three modes, set on the Settings page. Fog
changes slowly across a picture, so the faster modes estimate it on a smaller
copy and then remove it at full size.

| Mode | Fog is estimated on | Difference to Quality |
|---|---|---|
| Fast | at most 192 pixels | thin objects, such as twigs, can be a little lighter |
| Balanced | at most 320 pixels | not visible on our test photos |
| Quality | the full picture | none |

The engine uses WebAssembly SIMD: one instruction calculates several numbers. It
needs Chrome 91, Firefox 89, Safari 16.4 or newer. `rust-engine/.cargo/config.toml`
turns it on for every build, so that hidden folder must be copied along with the
code. A `RUSTFLAGS` environment variable would switch it off.

## Commands

| Task | Folder | Command |
|---|---|---|
| Develop | `web` | `npm run dev` |
| Rebuild only the engine | `web` | `npm run wasm` |
| Production build | `web` | `npm run build` |
| View the production build | `web` | `npm run preview` |
| Test the engine | `rust-engine` | `cargo test` |
| Test the engine from JavaScript | `web` | `npm test` |
| Measure the engine's speed | `web` | `npm run bench`, or `npm run bench -- --chrome` |
| Test the screens (needs Google Chrome) | `web` | `npm run test:e2e` |
| Run one test | `rust-engine` | `cargo test fast_version` |
| Run the tests in Docker | project folder | `docker compose run --rm --build test` |
| Lint and format | `rust-engine` | `cargo clippy --all-targets` and `cargo fmt` |

After changing Rust code while `npm run dev` is running, run `npm run wasm` in a
second terminal. The page then reloads.
