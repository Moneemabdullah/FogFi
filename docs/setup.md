# Setup on Linux

## 1. Rust

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

`rustup` installs and updates Rust. Open a new terminal, go to the project
folder and run:

```bash
rustc --version
```

This should print 1.100.1. `rust-toolchain.toml` asks for that version and for
the `wasm32-unknown-unknown` target, and rustup downloads both if needed.

If it prints another version, an older Rust in `/usr/bin` is being used. Put
rustup's folder first:

```bash
echo 'export PATH="$HOME/.cargo/bin:$PATH"' >> ~/.bashrc
source ~/.bashrc
```

## 2. wasm-pack

```bash
cargo install wasm-pack --version 0.15.2 --locked
```

This compiles Rust for the browser and writes the JavaScript that connects the
two. `--locked` uses the dependency versions its authors tested.

## 3. Node.js

Version 22.12 or newer, from https://nodejs.org or with nvm:

```bash
nvm install 24
```

## 4. Docker

Optional: it runs FogFi without the tools above, see [docker.md](docker.md).
Follow https://docs.docker.com/engine/install/ and check:

```bash
docker --version
docker compose version
```
