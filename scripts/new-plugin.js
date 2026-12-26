// Creates a working plugin to start from: npm run new-plugin -- <id>
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const id = process.argv[2] ?? "";
if (!/^[a-z][a-z0-9]*$/.test(id)) {
  console.error("Usage: npm run new-plugin -- <id>\nThe id is one lowercase word. It becomes the address: /<id>");
  process.exit(1);
}
const file = `src/plugins/${id}.blood`;
const list = "src/plugins.blood";
const registry = readFileSync(list, "utf8");
// Addresses and namespaces that the site already uses.
const taken = ["account", "admin", "cms", "db", "files", "forgot", "html", "invite", "kit", "login", "logout", "md", "notifications", "plugins", "preview",
  "register", "reset", "search", "setup", "std", "ui", "verify", "words"];
if (taken.includes(id) || existsSync(file) || registry.includes(` ${id}.`)) {
  console.error(`The name ${id} is already in use. Choose another.`);
  process.exit(1);
}
const name = id[0].toUpperCase() + id.slice(1);
writeFileSync(file, readFileSync("scripts/plugin-template.txt", "utf8").replaceAll("__id__", id).replaceAll("__Name__", name));
writeFileSync(list, registry.replace(/\}\n$/, `    provide { ${id}.${name} } { cms.visit(mut c, mut r)? }\n}\n`));
console.log(`Created ${file} and added it to ${list}.\nRun "npm run dev" and open /${id}.`);
