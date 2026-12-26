import { Hono } from "hono";
import { accountRoutes } from "./account.tsx";
import { adminRoutes } from "./admin.tsx";
import { authRoutes, isClaimed, sessionToken } from "./auth.tsx";
import { createCtx } from "./context.ts";
import { fileRoutes } from "./files.ts";
import { markdown } from "./markdown.ts";
import { plugins } from "./registry.ts";
import type { AppEnv, C, Ctx } from "./types.ts";
import { Empty, Heading, Prose, page } from "./ui.tsx";
import { Denied, NotFound, UserError, mustLogin, readForm } from "./util.ts";

const app = new Hono<AppEnv>();

// Reachable without logging in, even on a members-only site.
const OPEN = /^\/(login|logout|setup|register|forgot|theme\.css|(verify|invite|reset)\/)/;

app.use(async (c, next) => {
  const url = new URL(c.req.url);
  // Refuses forms posted from other sites.
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    const origin = c.req.header("origin");
    const same = origin ? origin === url.origin : c.req.header("sec-fetch-site") === "same-origin";
    if (!same) return c.text("Cross-site request refused", 403);
  }

  c.header("x-content-type-options", "nosniff");
  c.header("referrer-policy", "same-origin");
  c.header("x-frame-options", "DENY");
  c.header("content-security-policy",
    "default-src 'self'; img-src 'self' https: data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  if (url.protocol === "https:") c.header("strict-transport-security", "max-age=31536000");

  const ctx = await createCtx(c.env, { url: c.req.url, sessionToken: sessionToken(c), waitUntil: (p) => c.executionCtx.waitUntil(p) });
  c.set("ctx", ctx);
  c.header("cache-control", "private, no-store");
  if (ctx.setting<boolean>("site.private") && !ctx.user && !OPEN.test(url.pathname)) throw new Denied("login");
  await next();
});

app.onError((e, c) => {
  const cx = c as C;
  const ctx = cx.var.ctx as Ctx | undefined;
  if (!ctx) {
    console.error(e);
    return c.text("The site is not available right now. Please try again in a few minutes.", 500);
  }
  const wantsJson = c.req.header("accept")?.includes("application/json");
  const show = (status: 403 | 404 | 422 | 500, title: string, text: string) => {
    if (wantsJson) return c.json({ error: ctx.t(text) }, status);
    return page(cx, { title: ctx.t(title), status }, (
      <div class="narrow"><Heading title={ctx.t(title)} /><p>{ctx.t(text)}</p>
        <p>{status === 422 ? <a href={ctx.path} data-back>{ctx.t("Go back and try again")}</a> : <a href="/">{ctx.t("Go to the home page")}</a>}</p></div>
    ));
  };
  if (e instanceof Denied) {
    if (!ctx.user && !wantsJson) {
      const to = c.req.method === "GET" ? new URL(c.req.url).pathname + new URL(c.req.url).search : "/";
      return c.redirect(`/login?next=${encodeURIComponent(to)}`, 303);
    }
    return show(403, "No access", "Your account does not have permission to do this.");
  }
  if (e instanceof NotFound) return show(404, "Not found", "This page does not exist, or it was removed.");
  if (e instanceof UserError) return show(422, "That did not work", e.message);
  console.error(e);
  return show(500, "Something went wrong", "It is not your fault. Please try again in a moment.");
});

app.notFound(() => { throw new NotFound(); });

authRoutes(app);
accountRoutes(app);
fileRoutes(app);
adminRoutes(app);

app.get("/", async (c) => {
  const ctx = c.var.ctx;
  // A new site has no address saved yet, so this check costs nothing later on.
  if (!ctx.setting("site.url") && !(await isClaimed(ctx))) return c.redirect("/setup");
  const blocks = await Promise.all(ctx.plugins.filter((p) => p.home).map(async (p) => ({ column: p.home!.column, body: await p.home!.render(ctx) })));
  const intro = ctx.setting("site.intro");
  const [main, side] = (["main", "side"] as const).map((col) => blocks.filter((b) => b.column === col && b.body).map((b) => b.body));
  return page(c, {}, (
    <>
      <div class="hero">
        <h1>{ctx.setting("site.tagline") || ctx.setting("site.name")}</h1>
        {intro && <Prose text={intro} />}
      </div>
      <div class={side!.length && main!.length ? "columns" : ""}>
        {main!.length > 0 && <div class="col">{main}</div>}
        {side!.length > 0 && <div class="col">{side}</div>}
      </div>
      {!main!.length && !side!.length && <Empty>{ctx.t("There is nothing here yet.")}</Empty>}
    </>
  ));
});

app.get("/search", async (c) => {
  const ctx = c.var.ctx;
  const q = (c.req.query("q") ?? "").trim().slice(0, 80);
  const hits = q.length < 2 ? [] : (await Promise.all(ctx.plugins.map((p) => p.search?.(ctx, q) ?? []))).flat();
  return page(c, { title: ctx.t("Search") }, (
    <div class="narrow">
      <Heading title={ctx.t("Search")} />
      <form method="get" class="filters" role="search">
        <input type="search" name="q" value={q} minlength={2} required aria-label={ctx.t("Search")} /><button>{ctx.t("Search")}</button>
      </form>
      {q && !hits.length && <Empty>{ctx.t("Nothing found for “{q}”.", { q })}</Empty>}
      <ul class="list">
        {hits.map((h) => <li><div><a href={h.url}>{h.title}</a> <span class="meta">{ctx.t(h.kind)}</span>{h.excerpt && <p class="excerpt">{h.excerpt}</p>}</div></li>)}
      </ul>
    </div>
  ));
});

app.post("/preview", async (c) => {
  mustLogin(c.var.ctx);
  return c.html(markdown((await readForm(c)).text("text")));
});

app.get("/theme.css", (c) => {
  const color = c.var.ctx.setting("site.color");
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(color.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  // Dark or light text on the main color, whichever reads better.
  const text = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? "#111" : "#fff";
  return c.body(`:root{--accent:${color};--on-accent:${text}}`, 200, {
    "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=86400",
  });
});

for (const plugin of plugins) {
  const off = (ctx: Ctx) => !ctx.plugins.includes(plugin);
  for (const [base, register] of [[`/${plugin.id}`, plugin.routes], [`/admin/${plugin.id}`, plugin.admin]] as const) {
    if (!register) continue;
    const sub = new Hono<AppEnv>();
    sub.use(async (c, next) => {
      if (off(c.var.ctx)) throw new NotFound();
      await next();
    });
    register.call(plugin, sub);
    app.route(base, sub);
  }
}

export { app };
