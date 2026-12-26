# Instructions for coding agents

FogFi removes fog from photos, video files and the live camera. It runs completely in
the browser: a Rust engine compiled to WebAssembly works in a Web Worker, and React
shows the result. There is no backend, and pictures never leave the device.

People find the same workflow in [CONTRIBUTING.md](CONTRIBUTING.md). Claude Code reads
`CLAUDE.md` instead of this file: create one with the single line `@AGENTS.md`. Git
ignores it, so it stays on your computer.

## Where things are

| Path | Content |
|---|---|
| `rust-engine/src/` | The algorithms; `pipeline.rs` runs them in order, `wasm.rs` is the JavaScript interface |
| `web/src/engine/` | `FogEngine` starts the worker. Every screen uses it |
| `web/src/images/`, `video/`, `camera/` | Work with files and devices |
| `web/src/pages/` | One file for each screen: the visible part |
| `web/src/settings.ts` | All settings, their limits and defaults |
| `web/src/wasm/` | Generated. Never edit or commit it |
| `web/e2e/`, `web/tests/` | Tests in Chrome, and of the engine in Node.js |

Read [docs/architecture.md](docs/architecture.md) before changing how parts work
together, and [docs/algorithm.md](docs/algorithm.md) before changing the engine.

## Commands

| Folder | Command | Use |
|---|---|---|
| `web` | `npm ci` | Install packages, also after pulling changes |
| `web` | `npm run dev` | Development server |
| `web` | `npm run wasm` | Rebuild the engine after changing Rust code |
| `web` | `npm run build` | Types and production build |
| `web` | `npm test` | Engine tests from JavaScript |
| `web` | `npm run quality` | Picture quality scores, before and after changing the engine |
| `web` | `npm run test:e2e` | All screen tests, about 4 minutes. Needs Google Chrome |
| `web` | `npx playwright test video.spec --project phone` | One screen at one size |
| `rust-engine` | `cargo test` | Algorithm tests |
| `rust-engine` | `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings` | Format and lint |

If `rustc --version` does not print the version from `rust-toolchain.toml`, put
`~/.cargo/bin` first in `PATH`. Set `PORT=5300` to run screen tests while port 5173 is
in use.

## Workflow

1. Update `main` and create a branch: `feature/<topic>` or `fix/<topic>`.
2. Make one logical change for each commit. Its tests and documentation belong to it.
3. Run the checks for the parts you changed. Before a pull request, run all of them.
4. Open a pull request. GitHub runs the checks, and `main` accepts a change only when the
   job `check` has passed. Direct pushes to `main` are blocked.

Commit messages look like this, without lines about AI tools:

```
fix(web): explain a camera that never sends a picture

- show the message after three seconds
- add a test with an empty stream
```

Types: `feat` `fix` `refactor` `perf` `test` `docs` `chore` `style` `ci`.

Do not commit, push, merge or deploy unless the person you work for asked for it. Never
force-push. Never commit `.env` files, tokens or private keys.

## Rules that keep FogFi working

- **The engine knows no browser.** Only `wasm.rs` may use `wasm-bindgen`.
- **Never run the engine on the page's own thread.** Use `FogEngine`, call `dispose()`
  when finished, and wait for a result before sending the next frame. The pixels are
  moved: the `ImageData` that you pass in is empty afterwards.
- **Pass `continues: true`** for every video or camera frame except the first. It
  prevents flicker. Pass `live: true` where the result must keep up with a camera.
- **Limit memory.** Never load a whole video, never queue camera frames, and free
  object URLs, canvases, workers and camera tracks.
- **Nothing is uploaded.** Do not add analytics, fonts or scripts from other websites.
  The Content-Security-Policy blocks them.
- **That policy exists twice:** in `docker/nginx.conf` and in `web/vercel.json`. Change
  both, and test the production build, because the development server has no policy.
- **Do not rename the CI job `check`.** The rule that protects `main` waits for it.
- **SIMD** is turned on by `rust-engine/.cargo/config.toml`. Do not set `RUSTFLAGS`.
- **Settings** need a limit in `settings.ts` and a check in the Rust engine.

## Changing the design

The design is light: white, near-black and lime. The colours are at the top of
`web/src/styles.css`. There is no menu: the start screen opens every file, and Settings
and About open beside the current screen. Change `web/src/pages/`, `CompareSlider.tsx`,
`App.tsx`, `SidePanel.tsx` and the CSS files as needed. Keep `engine/`, `video/`, `camera/` and the other files in
`images/`: they contain no design, and their behaviour is tested.

The screen tests find elements by their visible names, such as the button "Remove fog",
and by `data-testid`. Keep these names, or change the tests in the same commit. Every
page must work at 375 pixels width and with the keyboard. The start screen and an open
photo must fit the window without scrolling. The start text is also in `web/index.html`,
for search engines: change both.

## Testing

- Add a test for every fixed bug, and see it fail without the fix.
- Never compare whole pictures with `assert.deepEqual` or `toEqual`. If such a test
  fails, it lists every difference and can use more than 10 GB of memory. Use
  `samePixels` in `web/tests/engine.test.js`.
- Do not rely on the engine being slow or fast. `slowEngine` in `web/e2e/helpers.ts`
  gives a test time to act.
- Use Chrome's test camera, never a real one.
- Report only results that you have seen. Do not invent speed numbers: measure with
  `npm run bench`, and name the device.

## Known limits

Not tested yet: Safari, real phones and real cameras. Sunsets and deep
blue skies can turn too dark, and very dense fog can look blue and grainy. [docs/testing.md](docs/testing.md) has the list.
