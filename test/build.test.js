// What a new version of Blood could change without anyone noticing.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { gzipSync } from "node:zlib";

const wasm = await readFile(new URL("../build/cms.wasm", import.meta.url));

test("the compiled site asks the platform for these four things only", () => {
  const module = new WebAssembly.Module(wasm);
  assert.deepEqual(WebAssembly.Module.imports(module).map((x) => `${x.module}.${x.name}`).sort(), ["env.cms_call", "env.cms_quick", "env.cms_read", "env.cms_respond"]);
  const names = WebAssembly.Module.exports(module).map((x) => x.name);
  // worker/index.js needs all of these.
  for (const name of ["memory", "blood_alloc", "__blood_last_trap_ptr", "cms_handle", "cms_scheduled"]) assert.ok(names.includes(name), name);
});

test("the compiled site stays small, because it has to start quickly", () => {
  const size = gzipSync(wasm).length;
  assert.ok(size < 600_000, `${size} bytes compressed`);
});
