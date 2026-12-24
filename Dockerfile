# syntax=docker/dockerfile:1

# Builds FogFi in several stages. Only the last one becomes the final image, so
# it contains the finished app and a web server, but no compilers or sources.
# See docs/docker.md.
#
# `RUN --mount=type=cache` keeps a folder between builds. It makes a rebuild
# fast and never becomes part of an image.

# ---- Rust and wasm-pack ----
FROM rust:1.100.1-slim-trixie AS rust
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    cargo install wasm-pack --version 0.15.2 --locked
WORKDIR /app
# Installs what this file asks for: rustfmt, clippy and the WebAssembly target.
COPY rust-toolchain.toml ./
RUN rustup toolchain install

# ---- The engine, compiled to WebAssembly ----
FROM rust AS engine
COPY rust-engine/ rust-engine/
# The same command as `npm run wasm`. `touch` marks the files as new, because Cargo
# would otherwise reuse old results if your files are older than the last build.
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/app/rust-engine/target \
    --mount=type=cache,target=/root/.cache/.wasm-pack \
    touch rust-engine/src/*.rs && \
    wasm-pack build rust-engine --target web --release --out-dir ../web/src/wasm --no-pack

# ---- Node.js and the npm packages ----
FROM node:24.24.0-trixie-slim AS packages
WORKDIR /app/web
# These two files rarely change, so Docker can usually skip `npm ci`.
COPY web/package.json web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

# ---- The website ----
FROM packages AS website
COPY web/ ./
COPY --from=engine /app/web/src/wasm/ src/wasm/
RUN npx tsc && npx vite build

# ---- All checks, for `docker compose run test` ----
FROM rust AS test
COPY --from=packages /usr/local/bin/node /usr/local/bin/
COPY --from=packages /usr/local/lib/node_modules/ /usr/local/lib/node_modules/
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm
COPY rust-engine/ rust-engine/
COPY --from=packages /app/web/node_modules/ web/node_modules/
COPY web/ web/
COPY docker/test.sh docker/
CMD ["sh", "docker/test.sh"]

# ---- The final image: a small web server that does not run as root ----
FROM nginxinc/nginx-unprivileged:1.30.6-alpine3.24-slim AS web
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=website /app/web/dist/ /usr/share/nginx/html/
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --start-interval=1s \
    CMD wget -q --spider http://127.0.0.1:8080/ || exit 1
