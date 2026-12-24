#!/bin/sh
# Runs every check that needs no browser. Stops at the first one that fails.
set -ex

cd /app/rust-engine
# Cargo would otherwise reuse old results if the files are older than the last run.
touch src/*.rs
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test

cd /app/web
npm test
