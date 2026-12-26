import { plugins } from "../plugins.ts";
import { ptBR } from "../i18n/pt-BR.ts";
import { coreMigrations } from "./schema.ts";
import type { Permission, SettingDef } from "./types.ts";

export const LOCALES: [string, string][] = [["en", "English"], ["pt-BR", "Português (Brasil)"]];

export const corePermissions: Permission[] = [
  { key: "users.view", label: "See the list of accounts", roles: ["moderator"] },
  { key: "users.approve", label: "Approve new accounts", roles: ["moderator"] },
  { key: "users.manage", label: "Invite, edit, suspend and remove accounts" },
  { key: "roles.assign", label: "Give roles to people" },
  { key: "roles.manage", label: "Create roles and choose what they can do" },
  { key: "settings.manage", label: "Change site settings and plugins" },
  { key: "files.upload", label: "Upload images and files", roles: ["editor", "moderator"] },
  { key: "files.manage", label: "See and delete all uploads", roles: ["editor"] },
  { key: "audit.view", label: "See the activity log" },
];

export const coreSettings: SettingDef[] = [
  { key: "site.name", label: "Site name", type: "text", default: "Community", required: true },
  { key: "site.tagline", label: "Tagline", type: "text", default: "" },
  { key: "site.intro", label: "Welcome text on the home page", type: "markdown", default: "" },
  { key: "site.footer", label: "Footer text", type: "text", default: "" },
  { key: "site.color", label: "Main color", type: "color", default: "#1f5fae" },
  { key: "site.logo", label: "Logo", type: "image", default: "" },
  { key: "site.locale", label: "Language", type: "select", default: "en", options: LOCALES },
  { key: "site.tz", label: "Time zone", help: "For example America/Sao_Paulo", type: "text", default: "UTC", required: true },
  { key: "site.url", label: "Site address", help: "Used in links sent by email", type: "text", default: "", required: true },
  {
    key: "site.registration", label: "Who can create an account", type: "select", default: "approval",
    options: [["approval", "Anyone, after approval"], ["open", "Anyone, right away"], ["closed", "Only people with an invitation"]],
  },
  { key: "site.private", label: "Only members can see the site", type: "bool", default: false },
];

export const allPermissions = [...corePermissions, ...plugins.flatMap((p) => p.permissions ?? [])];

export const migrations = [
  ...coreMigrations,
  ...plugins.flatMap((p) => (p.migrations ?? []).map((m) => ({ id: `${p.id}-${m.id}`, sql: m.sql }))),
];

export const settingDefs = new Map<string, SettingDef>([
  ...coreSettings.map((s) => [s.key, s] as const),
  ...plugins.flatMap((p) => [
    [`${p.id}.enabled`, { key: `${p.id}.enabled`, label: p.name, type: "bool", default: p.enabledByDefault ?? true }] as const,
    ...(p.settings ?? []).map((s) => [`${p.id}.${s.key}`, s] as const),
  ]),
]);

/** Changes whenever the code brings a new migration or permission. */
export const schemaVersion = [...migrations.map((m) => m.id), ...allPermissions.map((p) => p.key)].join(",");

export const dictionaries: Record<string, Record<string, string>> = { "pt-BR": { ...ptBR } };
for (const p of plugins) {
  for (const [locale, words] of Object.entries(p.locales ?? {})) {
    dictionaries[locale] = { ...words, ...dictionaries[locale] };
  }
}

export { plugins };
