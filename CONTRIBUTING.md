# Working on FogFi

This guide is for team members. Coding agents read [AGENTS.md](AGENTS.md), which has
the technical rules.

## First day

1. Ask the owner for access to the GitHub repository.
2. Install the tools: [docs/setup.md](docs/setup.md). If you only want to run the app,
   Docker is enough: [docs/docker.md](docs/docker.md).
3. Get the code and start it:

   ```bash
   git clone https://github.com/Moneemabdullah/FogFi.git
   cd FogFi/web
   npm ci
   npm run dev
   ```

4. Open the printed address. If the About page shows an engine version, everything works.
5. Read [docs/architecture.md](docs/architecture.md), then
   [docs/algorithm.md](docs/algorithm.md).

## Which part do I need?

| I want to change | Look in | Language |
|---|---|---|
| How a screen looks | `web/src/pages/` and the CSS files | TypeScript, CSS |
| How photos, videos or the camera are handled | `web/src/images/`, `video/`, `camera/` | TypeScript |
| How fog is removed | `rust-engine/src/` | Rust |
| The website, Docker or the checks | `web/vercel.json`, `Dockerfile`, `.github/` | Configuration |

You do not need to know Rust to work on the screens.

## Making a change

```bash
git switch main
git pull
git switch -c feature/my-change     # or fix/my-change
# change something, then test it
git add web/src/pages/Home.tsx      # name the files
git commit                          # write a short message, see AGENTS.md
git push -u origin feature/my-change
```

Then open a pull request on GitHub and describe what changed and how you tested it.
GitHub runs all checks and shows them as a graph. When `check` is green, the change can
be merged. Nobody can push to `main` directly.

If two people need the same file, talk first. Small pull requests cause fewer conflicts.

## Before you open a pull request

| Changed | Run |
|---|---|
| Rust code | In `rust-engine`: `cargo fmt`, `cargo clippy --all-targets`, `cargo test` |
| Anything | In `web`: `npm run build`, `npm test`, `npm run test:e2e` |

The screen tests take about 4 minutes and save screenshots in `web/test-results/`.

## If you use a coding agent

- Most agents read `AGENTS.md` on their own. For Claude Code, create a file
  `CLAUDE.md` in the project folder that contains only `@AGENTS.md`.
- Give it one clear task, and check its changes and test results yourself.
- Two agents must not work in the same folder. Give each its own copy:
  `git worktree add ../FogFi-video feature/video-change`.

## Publishing

Only the owner publishes the website: [docs/deployment.md](docs/deployment.md).

## Common problems

| Problem | Solution |
|---|---|
| `wasm-pack: command not found` | Install it, and put `~/.cargo/bin` in `PATH` ([setup](docs/setup.md)) |
| `Cannot find module` after `git pull` | Run `npm ci` in `web` |
| A Rust change has no effect | Run `npm run wasm` in `web` |
| Port 5173 is in use | Stop the other server, or use `PORT=5300 npm run test:e2e` for tests |
| The camera does not start | Open the app with `localhost` or HTTPS, and allow the camera |
| An old version appears | Close all FogFi tabs and open the page again |
