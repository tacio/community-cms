// Lists every text shown on the site that has no translation, for each language.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const files = readdirSync("src", { recursive: true }).filter((f) => f.endsWith(".blood") && !f.endsWith("_tests.blood"));
const string = String.raw`"((?:[^"\\$\n]|\\.)+)"`;
const all = (source, pattern) => [...source.matchAll(new RegExp(pattern, "g"))].flatMap((m) => m.slice(1)).filter(Boolean).map((s) => s.replace(/\\(["\\])/g, "$1"));

// Every function whose name is a language, such as pt_br, is a dictionary: a `match` from English to that language.
const used = new Set(), dictionaries = new Map();
let code = "";
for (const file of files) {
  const source = readFileSync(join("src", file), "utf8").replace(/^ *\/\/.*$/gm, "").replace(/^(?:priv |pub )?fn ([a-z]{2}(?:_[a-z]{2})?)\(text: str\) -> Option<str> \{[\s\S]*?^\}/gm, (body, locale) => {
    const words = dictionaries.get(locale) ?? dictionaries.set(locale, new Set()).get(locale);
    all(body, String.raw`${string} => "(?:[^"\\]|\\.)*"`).forEach((s) => words.add(s));
    return "";
  });
  code += source;
  for (const pattern of [
    String.raw`\.tv?\(${string}`, String.raw`\.tn\(${string}, ${string}`, String.raw`\.User\(${string}\)`, String.raw`\b(?:text|label|kind|name|description|help): ${string}`,
    String.raw`\btell\([^"\n]*${string}`, String.raw`\bTOO_MANY: str = ${string}`,
    // Tables of labels, the choices of a setting, error pages, and texts chosen by a condition.
    String.raw`\("[a-z]+", ${string}(?:, "[a-z]*")?\)`, String.raw`=> \(\d+, ${string}, ${string}\)`, String.raw`=> ${string},`, String.raw`\{ ${string} \}`,
  ]) all(source, pattern).filter((s) => s !== "button secondary" && /^[A-Z][^A-Z]|^[“{]|^[a-z]+ [a-z]/.test(s)).forEach((s) => used.add(s));
}
["The value of SETUP_CODE", "English"].forEach((s) => used.delete(s)); // Shown as they are.
// The editor's buttons, and names that administrators can change but that come with the site.
["Bold", "Italic", "Heading", "List", "Quote", "Link", "Image", "Preview", "Write", "Uploading…", "Upload failed", "Administrator", "Can do everything", "Visitor",
  "Anyone who is not logged in", "Every active account", "Moderator", "Keeps discussions healthy and approves new members", "Editor", "Publishes pages, news, events and polls",
].forEach((s) => used.add(s));

let problems = 0;
const say = (text) => { problems++; console.log(text); };
for (const [locale, words] of dictionaries) {
  for (const text of [...used].sort()) if (!words.has(text)) say(`${locale}: no translation for ${JSON.stringify(text)}`);
  for (const text of words) if (!code.includes(JSON.stringify(text)) && !code.includes(`'${text}'`)) say(`${locale}: nothing uses ${JSON.stringify(text)}`);
}
if (!dictionaries.size) say("No dictionary was found in src/.");
if (problems) process.exitCode = 1;
else console.log(`All ${used.size} texts are translated.`);
