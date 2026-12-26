// Creates .dev.vars from the example the first time you run the site locally.
import { copyFileSync, existsSync } from "node:fs";
if (!existsSync(".dev.vars")) copyFileSync(".dev.vars.example", ".dev.vars");
