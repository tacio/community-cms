// Creates a working plugin to start from: npm run new-plugin -- <id>
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const id = process.argv[2] ?? "";
if (!/^[a-z][a-z0-9]*$/.test(id)) {
  console.error("Usage: npm run new-plugin -- <id>\nThe id is one lowercase word. It becomes the address: /<id>");
  process.exit(1);
}
const file = `src/plugins/${id}.tsx`;
const registry = readFileSync("src/plugins.ts", "utf8");
if (existsSync(file) || new RegExp(`\\b${id}\\b`).test(registry)) {
  console.error(`There is already a plugin called ${id}.`);
  process.exit(1);
}
const name = id[0].toUpperCase() + id.slice(1);
writeFileSync(file, readFileSync("scripts/plugin-template.txt", "utf8").replaceAll("__id__", id).replaceAll("__Name__", name));
writeFileSync("src/plugins.ts", registry
  .replace(/(\n\n\/\*\* Every plugin)/, `\nimport ${id} from "./plugins/${id}.tsx";$1`)
  .replace(/(Plugin\[\] = \[[^\]]*)\]/, `$1, ${id}]`));
console.log(`Created ${file} and added it to src/plugins.ts.\nRun "npm run dev" and open /${id}.`);
