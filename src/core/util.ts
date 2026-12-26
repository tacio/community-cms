import type { Ctx } from "./types.ts";

/** A mistake the visitor can fix. The message is shown to them, translated. */
export class UserError extends Error {}
/** Shows the login page to visitors and a "no access" page to members. */
export class Denied extends Error {}
export class NotFound extends Error {}

export function must(ctx: Ctx, permission: string): void {
  if (!ctx.can(permission)) throw new Denied(permission);
}

export function mustLogin(ctx: Ctx): NonNullable<Ctx["user"]> {
  if (!ctx.user) throw new Denied("login");
  return ctx.user;
}

export function found<T>(row: T | null | undefined): T {
  if (!row) throw new NotFound();
  return row;
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

export const randomToken = (bytes = 32) => hex(crypto.getRandomValues(new Uint8Array(bytes)));

export async function sha256(text: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

/** Constant-time comparison of two strings of any length. */
export async function sameSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

export function slugify(text: string): string {
  const slug = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  return slug || "item";
}

/** Finds a free slug in `table`. `table` must be a literal, never user input. */
export async function uniqueSlug(db: D1Database, table: string, text: string, exceptId = 0): Promise<string> {
  const base = slugify(text);
  const { results } = await db
    .prepare(`SELECT slug FROM ${table} WHERE id != ? AND (slug = ? OR substr(slug, 1, ?) = ?)`)
    .bind(exceptId, base, base.length + 1, base + "-").all<{ slug: string }>();
  const taken = new Set(["new", ...results.map((r) => r.slug)]); // "new" is the address of the form.
  let slug = base;
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
  return slug;
}

/** Only same-site paths, so a crafted link cannot send people elsewhere after login. */
export function safePath(path: string | null | undefined): string {
  return path && /^\/(?![/\\])[^\s\\]*$/.test(path) ? path : "/";
}

export function safeUrl(url: string): string {
  if (!url) return "";
  try {
    const u = new URL(url);
    if (u.protocol === "https:" || u.protocol === "http:") return u.href;
  } catch { /* handled below */ }
  throw new UserError("Enter a full web address, starting with https://");
}

/** Typed access to a submitted form, with limits enforced on the server. */
export class Form {
  constructor(private data: FormData) {}

  str(name: string, opts: { max?: number; required?: boolean } = {}): string {
    const raw = this.data.get(name);
    const value = typeof raw === "string" ? raw.replace(/\r\n/g, "\n").trim() : "";
    if (opts.required && !value) throw new UserError("Please fill in all the required fields.");
    if (value.length > (opts.max ?? 200)) throw new UserError("One of the fields is too long.");
    return value;
  }
  text(name: string, opts: { required?: boolean } = {}): string {
    return this.str(name, { max: 50_000, ...opts });
  }
  /** Whole number, or null when empty. */
  int(name: string, opts: { min?: number; max?: number } = {}): number | null {
    const value = this.str(name, { max: 20 });
    if (!value) return null;
    const n = Number(value);
    if (!Number.isInteger(n) || n < (opts.min ?? 0) || n > (opts.max ?? 1_000_000)) {
      throw new UserError("One of the numbers is out of range.");
    }
    return n;
  }
  bool(name: string): boolean {
    return this.data.get(name) === "1";
  }
  all(name: string): string[] {
    return this.data.getAll(name).filter((v): v is string => typeof v === "string").slice(0, 200);
  }
  oneOf<const T extends string>(name: string, options: readonly T[]): T {
    const value = this.data.get(name);
    return options.find((o) => o === value) ?? options[0]!;
  }
  email(name = "email"): string {
    const value = this.str(name, { max: 200, required: true }).toLowerCase();
    if (!/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(value)) throw new UserError("Enter a valid email address.");
    return value;
  }
}

export const readForm = async (c: { req: { formData(): Promise<FormData> } }) => {
  try {
    return new Form(await c.req.formData());
  } catch {
    throw new UserError("The form could not be read. Please try again.");
  }
};

export function toCsv(rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    let s = String(v ?? "");
    // Stops spreadsheet programs from running a cell as a formula.
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return "\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** Counts an attempt. Returns true when there have been more than `max` in the window. */
export async function limited(ctx: Ctx, key: string, max: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const row = await ctx.db.prepare(
    `INSERT INTO rate_limits (key, count, reset_at) VALUES (?1, 1, ?2)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN reset_at < ?3 THEN 1 ELSE count + 1 END,
       reset_at = CASE WHEN reset_at < ?3 THEN ?2 ELSE reset_at END
     RETURNING count`,
  ).bind(key, now + windowMs, now).first<{ count: number }>();
  return (row?.count ?? 0) > max;
}

export const clientIp = (c: { req: { header(name: string): string | undefined } }) =>
  c.req.header("cf-connecting-ip") ?? "local";

export async function audit(ctx: Ctx, action: string, target = ""): Promise<void> {
  await ctx.db.prepare("INSERT INTO audit_log (user_id, action, target, created_at) VALUES (?, ?, ?, ?)")
    .bind(ctx.user?.id ?? null, action, target.slice(0, 200), Date.now()).run();
}

export const PAGE_SIZE = 20;
export const pageNumber = (c: { req: { query(name: string): string | undefined } }) =>
  Math.min(10_000, Math.max(1, Math.trunc(Number(c.req.query("page"))) || 1));
