# Testing

| What | Folder | Command |
|---|---|---|
| The algorithms | `rust-engine` | `cargo test` |
| Format and common mistakes | `rust-engine` | `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings` |
| The engine as WebAssembly | `web` | `npm test` |
| Every screen in Chrome | `web` | `npm run test:e2e` |
| One screen only | `web` | `npx playwright test camera` |
| Speed | `web` | `npm run bench` |
| Picture quality | `web` | `npm run quality` |

GitHub runs all of these except the speed and quality tables for every pull request.
The Actions tab shows the jobs as a graph:

```mermaid
flowchart LR
    E[Rust engine] --> C[check]
    A[WebAssembly] --> W[Website] --> C
    A --> P["Screens (phone)"] --> C
    A --> T["Screens (tablet)"] --> C
    A --> D["Screens (desktop)"] --> C
    A --> O["Screens (offline)"] --> C
```

Changes reach `main` only through a pull request whose `check` job has passed.

## Picture quality

`npm run quality` adds fog to generated landscapes, removes it and compares the result
with the true picture. Run it before and after changing the engine. `npm test` checks
limits for the same scenes. The scores cannot replace looking at real photos.

Balanced mode with CLAHE at 640 × 480, before and after sky protection was added. The
numbers are the usual error of a colour value: 0 is best, 255 is worst.

| Scene | Sky | Land |
|---|---|---|
| Clear day, white sky | 51.2 → 1.3 | 16.1 → 16.0 |
| Light fog, grey sky | 57.1 → 1.3 | 41.3 → 41.0 |
| Light fog, pale blue sky | 51.0 → 1.4 | 40.7 → 40.7 |
| Dense fog | 31.1 → 1.3 | 58.0 → 64.3 |

In dense fog the land keeps more fog than before. Without any processing its error is
97.7.

## What is tested

- **Algorithms:** known results, comparison with slow but simple versions, extreme
  sizes and settings. Fog is added to a clear picture, and removing it must bring the
  picture closer to the original.
- **WebAssembly:** settings, error messages, videos, memory.
- **Screens:** at phone (375 pixels), tablet (768) and desktop (1280) width. Every
  page must fit the screen and cause no errors.
- **Image:** opening, comparing, downloading, wrong and damaged files, very large photos.
- **Video:** number and time of the frames, sound, rotation, pause, stop, cleaning up.
- **Camera:** Chrome's test camera replaces a real one. Permission, stop, errors,
  hidden tab, frame limit.
- **Offline:** the production build with its server stopped, and updates.

Screenshots are in `web/test-results/` after each run.

## Look at it yourself

Automated tests cannot judge whether a picture looks good or whether a real phone
works. Before a presentation:

1. Open a real foggy photo and compare it with the slider.
2. Record a short video with a phone, process it and play the result.
3. Use the live camera on the device of the presentation and read the shown speed.

## Not tested so far

- Safari, iPhones and Android phones
- Real cameras and videos recorded by a phone
- Installing the app on a device
