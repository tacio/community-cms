#!/bin/sh
# `cms.Host` is provided by worker/index.js when the site starts, not when it is linked.
exec "${WASM_LD:-wasm-ld}" --allow-undefined "$@"
