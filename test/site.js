// Runs the real site in the same engine Cloudflare uses, with an empty database.
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const ORIGIN = "https://site.test";
const bundle = build({
  entryPoints: ["src/index.ts"], bundle: true, write: false, format: "esm", platform: "neutral", mainFields: ["module", "main"],
  conditions: ["workerd", "worker", "browser"], external: ["node:*", "cloudflare:*"], jsx: "automatic", jsxImportSource: "hono/jsx",
});

export async function startSite(bindings = {}, outboundService = undefined) {
  const script = (await bundle).outputFiles[0].text;
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script, compatibilityDate: "2026-12-01", compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["DB"], bindings: { SETUP_CODE: "code", ...bindings }, ...(outboundService && { outboundService }),
  }));
  const db = await mf.getD1Database("DB");
  return { mf, db, stop: () => mf.dispose(), visitor: () => new Visitor(mf), cron: async () => (await mf.getWorker()).scheduled() };
}

/** A browser without the browser: keeps cookies and sends forms. */
class Visitor {
  cookies = new Map();
  constructor(mf) { this.mf = mf; }

  async request(path, init = {}) {
    const res = await this.mf.dispatchFetch(ORIGIN + path, {
      redirect: "manual", ...init,
      headers: { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "), ...(init.method === "POST" ? { origin: ORIGIN } : {}), ...init.headers },
    });
    for (const line of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line);
      if (/max-age=0/i.test(line)) this.cookies.delete(name); else this.cookies.set(name, value);
    }
    return { status: res.status, location: res.headers.get("location"), headers: res.headers, text: await res.text() };
  }
  get(path) { return this.request(path); }
  post(path, fields = {}, headers = {}) {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) body.append(k, String(x));
    return this.request(path, { method: "POST", body, headers });
  }
  /** Stands in for the browser's password work. The server only ever sees the result. */
  static password(seed) { return { salt: "ab".repeat(16), key: Buffer.from(seed.padEnd(32, ".")).toString("hex").slice(0, 64) }; }

  setup() {
    return this.post("/setup", { code: "code", site: "Test", locale: "en", tz: "America/Sao_Paulo", name: "Ada", email: "ada@example.com", ...Visitor.password("ada") });
  }
  login(email, seed, next = "/") { return this.post("/login", { email, next, ...Visitor.password(seed) }); }
}
export const password = Visitor.password;

/** Creates an active member and returns their logged-in visitor and id. */
export async function addMember(site, admin, name, roles = []) {
  const link = /value="https:\/\/site\.test(\/invite\/\w+)"/.exec((await admin.post("/admin/invites", { email: "", role: "" })).text)[1];
  const visitor = site.visitor();
  await visitor.post(link, { name, email: `${name.toLowerCase()}@example.com`, ...password(name) });
  const { id } = await site.db.prepare("SELECT id FROM users WHERE name = ?").bind(name).first();
  if (roles.length) await admin.post(`/admin/users/${id}/roles`, { role: roles });
  return Object.assign(visitor, { id });
}
