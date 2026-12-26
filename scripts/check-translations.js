// Lists every text shown on the site that has no translation, for each language.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";

const out = await build({ entryPoints: ["src/core/registry.ts"], bundle: true, write: false, format: "esm", platform: "node", jsx: "automatic", jsxImportSource: "hono/jsx" });
const { dictionaries, plugins, corePermissions, coreSettings, LOCALES } = await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].contents).toString("base64"));

const used = new Set();
const files = readdirSync("src", { recursive: true }).filter((f) => /\.tsx?$/.test(f) && !/i18n|locales/.test(f));
for (const file of files) {
  const source = readFileSync(join("src", file), "utf8").replace(/^  locales: \{[\s\S]*?^  \},/m, "");
  const string = String.raw`"((?:[^"\\]|\\.)+)"`;
  for (const pattern of [
    String.raw`\bt\(${string}`, String.raw`(?:UserError|notify\([^{]*\{ text:)\(?\s*${string}`, String.raw`\btext(?: =|:) ${string}`, String.raw`show\(\d+, ${string}, ${string}`,
    String.raw`\btn\(\s*${string},\s*${string}`, String.raw`\b(?:label|kind|name): ${string}`,
  ]) for (const m of source.matchAll(new RegExp(pattern, "g"))) m.slice(1).forEach((s) => used.add(JSON.parse(`"${s}"`)));
  // Texts chosen by a condition inside t(…), and the maps of labels.
  for (const m of source.matchAll(/(?:const (?:answers|statusLabel) = \{|ctx\.t\(\{|\[)("?[\s\S]*?)(?:\} as const|\}\[|\}|\]\.map\(\((?:w|h)\))/g)) {
    if (/^\s*(going|active|pending|"Bold"|"Name")/.test(m[1])) for (const s of m[1].matchAll(/"([A-Z][^"]*)"/g)) used.add(s[1]);
  }
}
for (const p of plugins) {
  [p.name, p.description, ...(p.permissions ?? []).map((x) => x.label)].forEach((s) => used.add(s));
  for (const s of p.settings ?? []) [s.label, s.help, ...(s.options ?? []).map((o) => o[1])].forEach((x) => x && used.add(x));
}
corePermissions.forEach((p) => used.add(p.label));
for (const s of coreSettings) [s.label, s.help, ...(s.key === "site.locale" ? [] : s.options ?? []).map((o) => o[1])].forEach((x) => x && used.add(x));
["Administrator", "Can do everything", "Visitor", "Anyone who is not logged in", "Every active account", "Moderator", "Keeps discussions healthy and approves new members", "Editor", "Publishes pages, news, events and polls"].forEach((s) => used.add(s));

used.delete("new"); // An id, not a text.
let missing = 0;
for (const [locale] of LOCALES.filter(([l]) => l !== "en")) {
  for (const text of [...used].sort()) if (!(text in (dictionaries[locale] ?? {}))) { missing++; console.log(`${locale}: ${JSON.stringify(text)}`); }
}
if (missing) process.exitCode = 1;
else console.log(`All ${used.size} texts are translated.`);
