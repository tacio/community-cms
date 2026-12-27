// Compiles the Blood code in src/ to build/cms.wasm. Skips the work when nothing changed.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const out = join(root, "build/cms.wasm");
const sources = ["package.blood", "package.lock", ...readdirSync(join(root, "src"), { recursive: true }).map((f) => join("src", f))];
const newest = Math.max(...sources.map((f) => statSync(join(root, f)).mtimeMs));

if (existsSync(out) && statSync(out).mtimeMs >= newest) {
  console.log("build/cms.wasm is up to date");
} else {
  chmodSync(join(root, "scripts/wasm-ld.sh"), 0o755); // Some ways of copying a project lose this.
  const result = spawnSync("blood", ["build", "--opt", "z", "--emit", "cdylib", "--target", "wasm32-unknown-unknown", "-o", out], {
    cwd: root, stdio: "inherit",
    env: { ...process.env, PATH: `${process.env.PATH}:${join(homedir(), ".blood/bin")}`, BLOOD_WASM_LD: join(root, "scripts/wasm-ld.sh") },
  });
  if (result.error?.code === "ENOENT") console.error("Blood is not installed. See “What you need” in README.md.");
  process.exit(result.status ?? 1);
}
