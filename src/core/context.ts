import { allPermissions, dictionaries, migrations, plugins, schemaVersion, settingDefs } from "./registry.ts";
import type { Ctx, Env, Events, User, Vars } from "./types.ts";
import { DAY, sha256 } from "./util.ts";

export const SESSION_DAYS = 30;

/** Applies whatever the deployed code has that the database does not. */
async function migrate(db: D1Database): Promise<void> {
  await db.prepare("CREATE TABLE IF NOT EXISTS migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)").run();
  const { results } = await db.prepare("SELECT id FROM migrations").all<{ id: string }>();
  const done = new Set(results.map((r) => r.id));
  const now = Date.now();
  const batch: D1PreparedStatement[] = [];
  for (const m of migrations.filter((m) => !done.has(m.id))) {
    // Goes first: if another request is migrating too, this fails and the whole batch is undone.
    batch.push(db.prepare("INSERT INTO migrations VALUES (?, ?)").bind(m.id, now));
    batch.push(...m.sql.map((s) => db.prepare(s)));
  }
  const permissions = JSON.stringify(allPermissions.map((p) => ({ key: p.key, roles: p.roles ?? [] })));
  batch.push(
    db.prepare(
      `INSERT OR IGNORE INTO role_permissions (role_id, permission)
       SELECT r.value, p.value ->> 'key' FROM json_each(?) p, json_each(p.value -> 'roles') r
       WHERE p.value ->> 'key' NOT IN (SELECT key FROM known_permissions) AND r.value IN (SELECT id FROM roles)`,
    ).bind(permissions),
    db.prepare("INSERT OR IGNORE INTO known_permissions SELECT value ->> 'key' FROM json_each(?)").bind(permissions),
    db.prepare("INSERT OR REPLACE INTO settings VALUES ('schema', ?)").bind(JSON.stringify(schemaVersion)),
  );
  await db.batch(batch);
}

type SessionUser = User & { unread: number; session_expires: number };

async function load(db: D1Database, tokenHash: string) {
  const now = Date.now();
  // One round trip for everything a page needs before it starts.
  const [settings, users, roles, permissions] = await db.batch([
    db.prepare("SELECT key, value FROM settings"),
    db.prepare(
      `SELECT u.id, u.email, u.name, u.status, u.email_notifications, u.created_at, s.expires_at AS session_expires,
         (SELECT COUNT(*) FROM notifications n WHERE n.user_id = u.id AND n.read_at IS NULL) AS unread
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.status = 'active'`,
    ).bind(tokenHash, now),
    db.prepare("SELECT ur.role_id FROM sessions s JOIN user_roles ur ON ur.user_id = s.user_id WHERE s.token_hash = ?").bind(tokenHash),
    db.prepare(
      `SELECT role_id, permission FROM role_permissions WHERE role_id IN ('guest', 'member')
         OR role_id IN (SELECT ur.role_id FROM sessions s JOIN user_roles ur ON ur.user_id = s.user_id WHERE s.token_hash = ?)`,
    ).bind(tokenHash),
  ]);
  return {
    settings: new Map((settings!.results as { key: string; value: string }[]).map((r) => [r.key, JSON.parse(r.value)])),
    user: (users!.results[0] as SessionUser | undefined) ?? null,
    roles: (roles!.results as { role_id: string }[]).map((r) => r.role_id),
    permissions: permissions!.results as { role_id: string; permission: string }[],
  };
}

async function loadOrMigrate(db: D1Database, tokenHash: string) {
  try {
    const data = await load(db, tokenHash);
    if (data.settings.get("schema") === schemaVersion) return data;
  } catch (e) {
    if (!/no such (table|column)/.test(String(e))) throw e;
  }
  try {
    await migrate(db);
  } catch (e) {
    // Another request may have won the race. If so, the schema is ready now.
    const data = await load(db, tokenHash).catch(() => { throw e; });
    if (data.settings.get("schema") !== schemaVersion) throw e;
    return data;
  }
  return load(db, tokenHash);
}

interface RequestInfo {
  url?: string;
  sessionToken?: string;
  waitUntil(p: Promise<unknown>): void;
  /** Scheduled work: no user, every permission. */
  system?: boolean;
}

export async function createCtx(env: Env, info: RequestInfo): Promise<Ctx> {
  const tokenHash = info.sessionToken ? await sha256(info.sessionToken) : "";
  const { settings, user, roles: assigned, permissions: granted } = await loadOrMigrate(env.DB, tokenHash);

  const roles = user ? ["guest", "member", ...assigned] : ["guest"];
  const permissions = new Set(granted.filter((g) => roles.includes(g.role_id)).map((g) => g.permission));
  if (info.system) permissions.add("*");

  const setting = <T,>(key: string): T => {
    const def = settingDefs.get(key);
    return (settings.get(key) ?? def?.default) as T;
  };
  const locale = setting<string>("site.locale");
  const words = dictionaries[locale] ?? {};
  const t = (text: string, vars: Vars = {}) =>
    (words[text] ?? text).replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all));
  const url = info.url ? new URL(info.url) : null;

  // Extends the session at most once a day, to save writes.
  if (user && user.session_expires < Date.now() + (SESSION_DAYS - 1) * DAY) {
    info.waitUntil(env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?")
      .bind(Date.now() + SESSION_DAYS * DAY, tokenHash).run());
  }

  return {
    env, db: env.DB, user, roles, permissions,
    can: (p) => permissions.has("*") || permissions.has(p),
    setting, t,
    tn: (one, other, n, vars) => t(n === 1 ? one : other, { n, ...vars }),
    locale, tz: setting("site.tz"),
    origin: (setting<string>("site.url") || url?.origin || "").replace(/\/+$/, ""),
    path: url?.pathname ?? "/",
    unread: user?.unread ?? 0,
    plugins: plugins.filter((p) => setting(`${p.id}.enabled`)),
    waitUntil: info.waitUntil,
  };
}

export async function saveSettings(ctx: Ctx, values: Record<string, unknown>): Promise<void> {
  await ctx.db.prepare("INSERT OR REPLACE INTO settings SELECT key, json_quote(value) FROM json_each(?)")
    .bind(JSON.stringify(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === "boolean" ? Number(v) : v])))).run();
}

export async function emit<K extends keyof Events>(ctx: Ctx, name: K, payload: Events[K]): Promise<void> {
  for (const p of name === "user.deleted" ? plugins : ctx.plugins) await p.on?.[name]?.(ctx, payload);
}
