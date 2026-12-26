import {
  Action, Badge, Check, Editor, Empty, Field, Heading, Prose, Select, When, Denied, adminPage, audit, definePlugin, excerpt, flash, found, must, page,
  readForm, uniqueSlug, type C,
} from "../plugin-api.ts";

interface Page { id: number; slug: string; title: string; body: string; published: number; members_only: number; in_menu: number; position: number; updated_at: number }

const LABEL = "Pages";

const form = (c: C, p?: Page) => {
  const ctx = c.var.ctx;
  return (
    <form method="post" class="stack">
      <Field label={ctx.t("Title")} name="title" value={p?.title} required />
      <Editor ctx={ctx} label={ctx.t("Text")} name="body" value={p?.body} rows={18} />
      <Select label={ctx.t("Who can see it")} name="members_only" value={p?.members_only ?? 0} options={[[0, ctx.t("Everyone")], [1, ctx.t("Members")]]} />
      <Check label={ctx.t("Show in the menu")} name="in_menu" checked={Boolean(p?.in_menu ?? 1)} />
      <Field label={ctx.t("Position in the menu")} name="position" type="number" value={p?.position ?? 0} min={0} />
      <Check label={ctx.t("Published")} name="published" checked={Boolean(p?.published ?? 1)} />
      <button>{ctx.t("Save")}</button>
    </form>
  );
};

async function save(c: C, id: number): Promise<string> {
  const ctx = c.var.ctx;
  const f = await readForm(c);
  const title = f.str("title", { required: true }), body = f.text("body"), now = Date.now();
  const values = [title, body, Number(f.bool("published")), Number(f.bool("members_only")), Number(f.bool("in_menu")), f.int("position") ?? 0, now];
  let slug: string;
  if (id) {
    // The address stays the same when the title changes, so links keep working.
    const row = found(await ctx.db.prepare(
      "UPDATE pages SET title = ?, body = ?, published = ?, members_only = ?, in_menu = ?, position = ?, updated_at = ? WHERE id = ? RETURNING slug",
    ).bind(...values, id).first<{ slug: string }>());
    slug = row.slug;
  } else {
    slug = await uniqueSlug(ctx.db, "pages", title);
    const row = await ctx.db.prepare(
      "INSERT INTO pages (title, body, published, members_only, in_menu, position, updated_at, slug) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
    ).bind(...values, slug).first<{ id: number }>();
    id = row!.id;
  }
  await ctx.db.prepare("INSERT INTO page_revisions (page_id, title, body, user_id, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(id, title, body, ctx.user!.id, now).run();
  await audit(ctx, "page.save", title);
  return slug;
}

export default definePlugin({
  id: "pages",
  name: LABEL,
  description: "Fixed pages, such as “About us”, with a menu and earlier versions.",
  permissions: [{ key: "pages.manage", label: "Create and edit pages", roles: ["editor"] }],
  migrations: [{
    id: "001",
    sql: [
      `CREATE TABLE pages (
        id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, body TEXT NOT NULL,
        published INTEGER NOT NULL, members_only INTEGER NOT NULL, in_menu INTEGER NOT NULL, position INTEGER NOT NULL, updated_at INTEGER NOT NULL
      )`,
      `CREATE TABLE page_revisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
        title TEXT NOT NULL, body TEXT NOT NULL, user_id INTEGER, created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX page_revisions_page ON page_revisions(page_id)`,
    ],
  }],
  async nav(ctx) {
    const { results } = await ctx.db.prepare("SELECT slug, title FROM pages WHERE published = 1 AND in_menu = 1 AND members_only <= ? ORDER BY position, title LIMIT 12")
      .bind(ctx.user ? 1 : 0).all<Page>();
    return results.map((p) => ({ href: `/pages/${p.slug}`, label: p.title }));
  },
  adminNav: [{ href: "/admin/pages", label: LABEL, permission: "pages.manage" }],

  routes(app) {
    app.get("/:slug", async (c) => {
      const ctx = c.var.ctx;
      const p = found(await ctx.db.prepare("SELECT * FROM pages WHERE slug = ?").bind(c.req.param("slug")).first<Page>());
      const editor = ctx.can("pages.manage");
      if (!p.published && !editor) found(null);
      if (p.members_only && !ctx.user) throw new Denied("login");
      return page(c, { title: p.title }, (
        <article class="narrow">
          <Heading title={p.title}>{editor && <a class="button secondary" href={`/admin/pages/${p.id}`}>{ctx.t("Edit")}</a>}</Heading>
          {!p.published && <Badge tone="warn">{ctx.t("Draft")}</Badge>}
          <Prose text={p.body} />
        </article>
      ));
    });
  },

  admin(app) {
    app.use(async (c, next) => { must(c.var.ctx, "pages.manage"); await next(); });

    app.get("/", async (c) => {
      const ctx = c.var.ctx;
      const { results } = await ctx.db.prepare("SELECT * FROM pages ORDER BY position, title").all<Page>();
      return adminPage(c, { title: ctx.t(LABEL) }, (
        <>
          <Heading title={ctx.t(LABEL)}><a class="button" href="/admin/pages/new">{ctx.t("New page")}</a></Heading>
          {!results.length && <Empty>{ctx.t("No pages yet. “About us” is a good first one.")}</Empty>}
          <ul class="list">{results.map((p) => (
            <li><div><a href={`/admin/pages/${p.id}`}>{p.title}</a><br /><span class="meta">/pages/{p.slug} · <When ctx={ctx} at={p.updated_at} /></span></div>
              {!p.published && <Badge tone="warn">{ctx.t("Draft")}</Badge>}</li>
          ))}</ul>
        </>
      ));
    });

    app.get("/new", (c) => adminPage(c, { title: c.var.ctx.t("New page") }, <><Heading title={c.var.ctx.t("New page")} />{form(c)}</>));
    app.post("/new", async (c) => c.redirect(`/pages/${await save(c, 0)}`, 303));

    app.get("/:id{[0-9]+}", async (c) => {
      const ctx = c.var.ctx;
      const p = found(await ctx.db.prepare("SELECT * FROM pages WHERE id = ?").bind(c.req.param("id")).first<Page>());
      // ?version=… fills the form with an earlier text. Nothing changes until it is saved.
      const old = c.req.query("version") && await ctx.db.prepare("SELECT title, body FROM page_revisions WHERE id = ? AND page_id = ?")
        .bind(c.req.query("version"), p.id).first<{ title: string; body: string }>();
      const { results } = await ctx.db.prepare(
        "SELECT r.id, r.created_at, u.name FROM page_revisions r LEFT JOIN users u ON u.id = r.user_id WHERE r.page_id = ? ORDER BY r.id DESC LIMIT 20",
      ).bind(p.id).all<{ id: number; created_at: number; name: string | null }>();
      return adminPage(c, { title: p.title }, (
        <>
          <Heading title={p.title}>
            <a class="button secondary" href={`/pages/${p.slug}`}>{ctx.t("View")}</a>
            <Action action={`/admin/pages/${p.id}/delete`} label={ctx.t("Delete")} kind="danger" confirm={ctx.t("Delete this page and its earlier versions?")} />
          </Heading>
          {old && <p class="flash">{ctx.t("This is an earlier version. Save to bring it back.")}</p>}
          {form(c, old ? { ...p, ...old } : p)}
          <section>
            <h2>{ctx.t("Earlier versions")}</h2>
            <ul class="list">{results.map((r) => <li><a href={`?version=${r.id}`}><When ctx={ctx} at={r.created_at} /></a><span class="meta">{r.name}</span></li>)}</ul>
          </section>
        </>
      ));
    });
    app.post("/:id{[0-9]+}", async (c) => {
      const slug = await save(c, Number(c.req.param("id")));
      flash(c, c.var.ctx.t("Saved."));
      return c.redirect(`/pages/${slug}`, 303);
    });
    app.post("/:id{[0-9]+}/delete", async (c) => {
      const ctx = c.var.ctx;
      const p = found(await ctx.db.prepare("DELETE FROM pages WHERE id = ? RETURNING title").bind(c.req.param("id")).first<Page>());
      await audit(ctx, "page.delete", p.title);
      return c.redirect("/admin/pages", 303);
    });
  },

  async search(ctx, q) {
    const { results } = await ctx.db.prepare(
      `SELECT slug, title, body FROM pages WHERE published = 1 AND members_only <= ?
       AND (instr(lower(title), lower(?2)) OR instr(lower(body), lower(?2))) LIMIT 10`,
    ).bind(ctx.user ? 1 : 0, q).all<Page>();
    return results.map((p) => ({ title: p.title, url: `/pages/${p.slug}`, kind: "Page", excerpt: excerpt(p.body) }));
  },
  locales: {
    "pt-BR": {
      "Pages": "Páginas", "Page": "Página", "New page": "Nova página",
      "Fixed pages, such as “About us”, with a menu and earlier versions.": "Páginas fixas, como “Quem somos”, com menu e versões anteriores.",
      "Create and edit pages": "Criar e editar páginas", "Show in the menu": "Mostrar no menu", "Position in the menu": "Posição no menu",
      "No pages yet. “About us” is a good first one.": "Nenhuma página ainda. “Quem somos” é um bom começo.",
      "Delete this page and its earlier versions?": "Excluir esta página e suas versões anteriores?",
      "This is an earlier version. Save to bring it back.": "Esta é uma versão anterior. Salve para restaurá-la.", "Earlier versions": "Versões anteriores",
    },
  },
});
