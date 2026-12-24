# FogFi in Docker

Docker packs a program together with everything it needs. You can run FogFi this
way without installing Rust, wasm-pack or Node.js.

| Word | Meaning |
|---|---|
| Image | The finished package: here a small web server and the built app |
| Container | A running copy of an image |
| `Dockerfile` | The recipe for the images |
| `compose.yaml` | Which containers to run, and with which settings |
| Volume | A folder that Docker keeps when a container is removed |

You need Docker with Compose: see [setup.md](setup.md). Run all commands in the
project folder, which contains `compose.yaml`.

## Start the app

```bash
docker compose up --build --detach
```

- `up` creates and starts the container.
- `--build` builds the image first. Without it, Docker reuses the last image and
  you do not see your changes.
- `--detach` keeps it running in the background, so you can use the terminal.

Then open http://localhost:8080. The first build downloads and compiles the tools
and takes several minutes. Later builds only repeat what has changed.

If port 8080 is already in use, choose another one:

```bash
FOGFI_PORT=9000 docker compose up --build --detach
```

## Look and stop

```bash
docker compose ps         # is it running? "healthy" means that the page answers
docker compose logs web   # messages of the web server
docker compose down       # stop and remove the container
```

The container starts again when the computer restarts, until you run `down`.

## Run the tests

```bash
docker compose run --rm --build test
```

- `run test` starts the `test` service once and shows its output.
- `--rm` removes the container afterwards.
- `--build` copies your current code into the image first.

It checks the format of the Rust code, runs clippy, `cargo test` and `npm test`,
and stops at the first failure. The tests of the screens need Google Chrome and
stay outside Docker: run `npm run test:e2e` in the `web` folder.

## Free the disk space

```bash
docker compose --profile test down --volumes
docker image rm fogfi-web fogfi-test
```

The first command removes FogFi's containers and its volumes (`--volumes`).
`--profile test` includes the test service. The second removes the images; it
reports an error for one that you never built. Nothing of yours is lost: FogFi
stores no data in Docker.

Docker also keeps a build cache, which all your projects share.
`docker builder prune` empties the unused part of it. The next builds are then slow.

## How the image is built

```mermaid
flowchart LR
    R[rust<br/>Rust, wasm-pack] --> E[engine<br/>.wasm file]
    P[packages<br/>Node.js, npm ci] --> W[website<br/>Vite build]
    E --> W
    W --> F[web<br/>nginx + finished files]
    R --> T[test]
    P --> T
```

Each box is a stage in the `Dockerfile`. Only `web` becomes the image that you run.
The compilers stay behind, which keeps it small. If you change only TypeScript,
Docker reuses the engine from the last build.

The web server's settings are in `docker/nginx.conf`. It does not run as root, it
cannot change its files, and it tells the browser what the page may do. If you add
something from another website, such as a font, the browser blocks it until you
allow it in the `Content-Security-Policy` line. The development server
(`npm run dev`) does not have these rules, so test such changes in Docker too.

## Updates and offline use

The built app saves its own files in the browser and also opens offline. After you
start a new version, an open page continues with the old one, so that no video is
interrupted. Reload the page to update. If FogFi is open in several tabs, close all
of them first. Allow a moment for the download: the new version may only appear at
the second reload.

## Use the camera from a phone

Browsers allow the camera only on `localhost` or over HTTPS. On the phone,
`localhost` is the phone itself. An address like `http://192.168.1.20:8080` is not
HTTPS, so the camera is blocked there. The same rule applies to installing the app
and to offline use. That is why `compose.yaml` lets only this computer connect.

These are the usual ways. None of them is set up in this project.

| Way | How it works | Good for |
|---|---|---|
| USB cable, Android | Chrome on the computer passes `localhost` on to the phone | A quick test. Nothing becomes public |
| Hosting service | You upload the content of `web/dist`; the service provides HTTPS | A link that everybody can open |
| Tunnel | A program gives your computer a temporary public HTTPS address | A short demonstration |
| Own certificate | A tool such as mkcert makes a certificate, and you install it on the phone | A network without internet |

**USB cable:** turn on USB debugging in the phone's developer options and connect
the cable. On the computer, open `chrome://inspect/#devices` in Chrome, choose
"Port forwarding", enter port `8080` and address `localhost:8080`, and enable it.
Then open `http://localhost:8080` in Chrome on the phone.

**Hosting service:** `docker/nginx.conf` is not used there, so set the same headers
in the service's own settings. FogFi must be at the top level of its address
(`https://fogfi.example/`, not `https://example.com/fogfi/`).

**Tunnel:** everybody who knows the address can open the app while it runs. Their
pictures still stay on their own devices, because FogFi never uploads them.
