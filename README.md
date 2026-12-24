# FogFi

**Real-Time Fog Removal System.** A lightweight web app that removes fog, haze
and mist from images, videos and the live camera.

Everything runs in the browser: a Rust engine compiled to WebAssembly does the
image processing, so pictures never leave the user's device and nothing has to
be installed. It uses classical image processing, not neural networks.

## Status

**Phase 5 of 13 is done.** The engine removes fog, raises contrast with CLAHE and
can be called from JavaScript. The page does not use it yet: that comes next.

Known limits: very dense fog can take on a blue tint and look grainy, skies can
turn too dark, and the fog colour is less accurate if no distant haze is visible.

## Run it

You need Rust (rustup), wasm-pack and Node.js: see [docs/setup.md](docs/setup.md).

```bash
cd web
npm install     # once
npm run dev     # then open the address it prints
```

The page should say "Rust engine 0.1.0 is running".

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

## Commands

| Task | Folder | Command |
|---|---|---|
| Develop | `web` | `npm run dev` |
| Rebuild only the engine | `web` | `npm run wasm` |
| Production build | `web` | `npm run build` |
| View the production build | `web` | `npm run preview` |
| Test the engine | `rust-engine` | `cargo test` |
| Test the engine from JavaScript | `web` | `npm test` |
| Run one test | `rust-engine` | `cargo test fast_version` |
| Lint and format | `rust-engine` | `cargo clippy --all-targets` and `cargo fmt` |

After changing Rust code while `npm run dev` is running, run `npm run wasm` in a
second terminal. The page then reloads.
