import {
  Action, Badge, Check, Denied, Editor, Empty, Field, Heading, ImageField, PAGE_SIZE, Pager, Person, Prose, Select, TextArea, When, audit, definePlugin,
  excerpt, flash, found, limited, HOUR, UserError, must, mustLogin, notify, page, pageNumber, paged, readForm, uniqueSlug, type C, type Ctx,
} from "../plugin-api.ts";

interface Post { id: number; slug: string; title: string; body: string; cover: string; published_at: number | null; members_only: number; user_id: number; author: string | null }

const VISIBLE = "p.published_at <= ?1 AND p.members_only <= ?2";
const SELECT = "SELECT p.*, u.name AS author FROM news p LEFT JOIN users u ON u.id = p.user_id";
const sees = (ctx: Ctx) => [Date.now(), ctx.user ? 1 : 0] as const;

const Item = ({ ctx, post }: { ctx: Ctx; post: Post }) => (
  <article class="news-item">
    {post.cover && <a href={`/news/${post.slug}`} tabindex={-1} aria-hidden="true"><img src={post.cover} alt="" loading="lazy" /></a>}
    <div>
      <h3><a href={`/news/${post.slug}`}>{post.title}</a></h3>
      <p class="meta">{post.published_at ? <When ctx={ctx} at={post.published_at} only="date" /> : <Badge tone="warn">{ctx.t("Draft")}</Badge>}</p>
      <p>{excerpt(post.body)}</p>
    </div>
  </article>
);

const form = (c: C, p?: Post) => {
  const ctx = c.var.ctx;
  return (
    <form method="post" class="stack">
      <Field label={ctx.t("Title")} name="title" value={p?.title} required />
      <Editor ctx={ctx} label={ctx.t("Text")} name="body" value={p?.body} required rows={14} />
      <ImageField ctx={ctx} label={ctx.t("Cover image")} name="cover" value={p?.cover} />
      <Select label={ctx.t("Who can see it")} name="members_only" value={p?.members_only ?? 0} options={[[0, ctx.t("Everyone")], [1, ctx.t("Members")]]} />
      <Check label={ctx.t("Published")} name="published" checked={p ? Boolean(p.published_at) : true} />
      {!p?.published_at && <Check label={ctx.t("Notify all members")} name="notify" />}
      <button>{ctx.t("Save")}</button>
    </form>
  );
};

async function save(c: C, old?: Post): Promise<string> {
  const ctx = c.var.ctx;
  const f = await readForm(c);
  const title = f.str("title", { required: true }), cover = f.str("cover", { max: 400 });
  if (cover && !/^\/(?!\/)/.test(cover)) throw new UserError("Images must be uploaded here, with an address that starts with /files/.");
  const published = f.bool("published") ? (old?.published_at ?? Date.now()) : null;
  const slug = old?.slug ?? await uniqueSlug(ctx.db, "news", title);
  const values = [title, f.text("body", { required: true }), cover, published, Number(f.bool("members_only"))];
  if (old) await ctx.db.prepare("UPDATE news SET title = ?, body = ?, cover = ?, published_at = ?, members_only = ? WHERE id = ?").bind(...values, old.id).run();
  else await ctx.db.prepare("INSERT INTO news (title, body, cover, published_at, members_only, slug, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(...values, slug, ctx.user!.id).run();
  await audit(ctx, "news.save", title);
  if (published && !old?.published_at && f.bool("notify")) {
    const { results } = await ctx.db.prepare("SELECT id FROM users WHERE status = 'active'").all<{ id: number }>();
    await notify(ctx, results.map((r) => r.id), { text: "News: {title}", vars: { title }, url: `/news/${slug}`, email: true });
  }
  return slug;
}

const xml = (s: string) => s.replace(/[<>&"']/g, (ch) => `&#${ch.charCodeAt(0)};`).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");

export default definePlugin({
  id: "news",
  name: "News",
  description: "Announcements with comments, a notification to members and an RSS feed.",
  permissions: [
    { key: "news.manage", label: "Publish news", roles: ["editor"] },
    { key: "news.comment", label: "Comment on news", roles: ["member"] },
    { key: "news.moderate", label: "Delete any comment", roles: ["moderator", "editor"] },
  ],
  settings: [{ key: "comments", label: "Allow comments", type: "bool", default: true }],
  migrations: [{
    id: "001",
    sql: [
      `CREATE TABLE news (
        id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, body TEXT NOT NULL, cover TEXT NOT NULL,
        published_at INTEGER, members_only INTEGER NOT NULL, user_id INTEGER
      )`,
      `CREATE INDEX news_date ON news(published_at)`,
      `CREATE TABLE news_comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT, news_id INTEGER NOT NULL REFERENCES news(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX news_comments_news ON news_comments(news_id)`,
    ],
  }],
  nav: [{ href: "/news", label: "News" }],

  routes(app) {
    app.get("/", async (c) => {
      const ctx = c.var.ctx, n = pageNumber(c), editor = ctx.can("news.manage");
      const { results } = await ctx.db.prepare(`${SELECT} WHERE (${VISIBLE}) OR ?3 ORDER BY p.published_at IS NULL DESC, p.published_at DESC LIMIT ?4 OFFSET ?5`)
        .bind(...sees(ctx), editor ? 1 : 0, PAGE_SIZE + 1, (n - 1) * PAGE_SIZE).all<Post>();
      const { rows, more } = paged(results);
      return page(c, { title: ctx.t("News") }, (
        <div class="narrow">
          <Heading title={ctx.t("News")}>{editor && <a class="button" href="/news/new">{ctx.t("Write news")}</a>}</Heading>
          {!rows.length && <Empty>{ctx.t("No news yet.")}</Empty>}
          {rows.map((p) => <Item ctx={ctx} post={p} />)}
          <Pager ctx={ctx} page={n} more={more} />
          <p class="meta"><a href="/news/feed.xml">RSS</a></p>
        </div>
      ));
    });

    app.get("/feed.xml", async (c) => {
      const ctx = c.var.ctx;
      const { results } = await ctx.db.prepare(`${SELECT} WHERE ${VISIBLE} ORDER BY p.published_at DESC LIMIT 20`).bind(Date.now(), 0).all<Post>();
      return c.body(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>${xml(ctx.setting("site.name"))}</title><link>${xml(ctx.origin)}/news</link><description>${xml(ctx.setting("site.tagline"))}</description>
${results.map((p) => `<item><title>${xml(p.title)}</title><link>${xml(ctx.origin)}/news/${p.slug}</link><guid>${xml(ctx.origin)}/news/${p.slug}</guid><pubDate>${new Date(p.published_at!).toUTCString()}</pubDate><description>${xml(excerpt(p.body, 400))}</description></item>`).join("\n")}
</channel></rss>`, 200, { "content-type": "application/rss+xml; charset=utf-8" });
    });

    app.get("/new", (c) => {
      must(c.var.ctx, "news.manage");
      const title = c.var.ctx.t("Write news");
      return page(c, { title }, <div class="narrow"><Heading title={title} />{form(c)}</div>);
    });
    app.post("/new", async (c) => {
      must(c.var.ctx, "news.manage");
      return c.redirect(`/news/${await save(c)}`, 303);
    });

    const load = async (c: C) => {
      const ctx = c.var.ctx;
      const p = found(await ctx.db.prepare(`${SELECT} WHERE p.slug = ?`).bind(c.req.param("slug")).first<Post>());
      if (!ctx.can("news.manage")) {
        if (!p.published_at || p.published_at > Date.now()) found(null);
        if (p.members_only && !ctx.user) throw new Denied("login");
      }
      return p;
    };

    app.get("/:slug", async (c) => {
      const ctx = c.var.ctx, p = await load(c), editor = ctx.can("news.manage");
      const comments = ctx.setting<boolean>("news.comments");
      const { results } = comments ? await ctx.db.prepare(
        "SELECT m.*, u.name FROM news_comments m LEFT JOIN users u ON u.id = m.user_id WHERE m.news_id = ? ORDER BY m.id LIMIT 300",
      ).bind(p.id).all<{ id: number; user_id: number; body: string; created_at: number; name: string | null }>() : { results: [] };
      return page(c, { title: p.title }, (
        <article class="narrow">
          <Heading title={p.title} sub={<>{p.published_at ? <When ctx={ctx} at={p.published_at} only="date" /> : <Badge tone="warn">{ctx.t("Draft")}</Badge>} · <Person ctx={ctx} name={p.author} /></>}>
            {editor && <a class="button secondary" href={`/news/${p.slug}/edit`}>{ctx.t("Edit")}</a>}
          </Heading>
          {p.cover && <img class="cover" src={p.cover} alt="" />}
          <Prose text={p.body} />
          {comments && (
            <section id="comments">
              <h2>{ctx.t("Comments")}</h2>
              {!results.length && <p class="meta">{ctx.t("No comments yet.")}</p>}
              {results.map((m) => (
                <div class="post">
                  <div class="meta"><Person ctx={ctx} name={m.name} /> · <When ctx={ctx} at={m.created_at} />
                    {(m.user_id === ctx.user?.id || ctx.can("news.moderate")) && <> · <Action action={`/news/${p.slug}/comments/${m.id}/delete`} label={ctx.t("Delete")} kind="link" confirm={ctx.t("Delete this comment?")} /></>}
                  </div>
                  <Prose text={m.body} />
                </div>
              ))}
              {ctx.can("news.comment") && ctx.user ? (
                <form method="post" action={`/news/${p.slug}/comments`} class="stack"><TextArea label={ctx.t("Your comment")} name="body" required /><button>{ctx.t("Comment")}</button></form>
              ) : !ctx.user && <p><a href={`/login?next=${encodeURIComponent(ctx.path)}`}>{ctx.t("Log in to comment")}</a></p>}
            </section>
          )}
        </article>
      ));
    });

    app.post("/:slug/comments", async (c) => {
      const ctx = c.var.ctx, user = mustLogin(ctx), p = await load(c);
      must(ctx, "news.comment");
      if (!ctx.setting<boolean>("news.comments")) found(null);
      if (await limited(ctx, `comment:${user.id}`, 30, HOUR)) throw new UserError("You are posting too fast. Wait a few minutes.");
      const body = (await readForm(c)).str("body", { required: true, max: 2000 });
      await ctx.db.prepare("INSERT INTO news_comments (news_id, user_id, body, created_at) VALUES (?, ?, ?, ?)").bind(p.id, user.id, body, Date.now()).run();
      await notify(ctx, [p.user_id], { text: "New comment on “{title}”", vars: { title: p.title }, url: `/news/${p.slug}` });
      return c.redirect(`/news/${p.slug}#comments`, 303);
    });
    app.post("/:slug/comments/:id/delete", async (c) => {
      const ctx = c.var.ctx, user = mustLogin(ctx);
      await ctx.db.prepare("DELETE FROM news_comments WHERE id = ? AND (user_id = ? OR ?)").bind(c.req.param("id"), user.id, ctx.can("news.moderate") ? 1 : 0).run();
      return c.redirect(`/news/${c.req.param("slug")}#comments`, 303);
    });

    app.get("/:slug/edit", async (c) => {
      const ctx = c.var.ctx;
      must(ctx, "news.manage");
      const p = await load(c);
      return page(c, { title: p.title }, (
        <div class="narrow">
          <Heading title={ctx.t("Edit")}><Action action={`/news/${p.slug}/delete`} label={ctx.t("Delete")} kind="danger" confirm={ctx.t("Delete this and its comments?")} /></Heading>
          {form(c, p)}
        </div>
      ));
    });
    app.post("/:slug/edit", async (c) => {
      must(c.var.ctx, "news.manage");
      const slug = await save(c, await load(c));
      flash(c, c.var.ctx.t("Saved."));
      return c.redirect(`/news/${slug}`, 303);
    });
    app.post("/:slug/delete", async (c) => {
      const ctx = c.var.ctx;
      must(ctx, "news.manage");
      const p = await load(c);
      await ctx.db.prepare("DELETE FROM news WHERE id = ?").bind(p.id).run();
      await audit(ctx, "news.delete", p.title);
      return c.redirect("/news", 303);
    });
  },

  home: {
    column: "main",
    async render(ctx) {
      const { results } = await ctx.db.prepare(`${SELECT} WHERE ${VISIBLE} ORDER BY p.published_at DESC LIMIT 4`).bind(...sees(ctx)).all<Post>();
      if (!results.length) return null;
      return <section class="block"><h2><a href="/news">{ctx.t("News")}</a></h2>{results.map((p) => <Item ctx={ctx} post={p} />)}</section>;
    },
  },
  async search(ctx, q) {
    const { results } = await ctx.db.prepare(`${SELECT} WHERE ${VISIBLE} AND (instr(lower(p.title), lower(?3)) OR instr(lower(p.body), lower(?3))) ORDER BY p.published_at DESC LIMIT 10`)
      .bind(...sees(ctx), q).all<Post>();
    return results.map((p) => ({ title: p.title, url: `/news/${p.slug}`, kind: "News", excerpt: excerpt(p.body) }));
  },
  locales: {
    "pt-BR": {
      "News": "Notícias", "Announcements with comments, a notification to members and an RSS feed.": "Avisos com comentários, notificação aos membros e feed RSS.",
      "Publish news": "Publicar notícias", "Comment on news": "Comentar notícias", "Delete any comment": "Excluir qualquer comentário", "Allow comments": "Permitir comentários",
      "Cover image": "Imagem de capa", "Notify all members": "Notificar todos os membros", "Write news": "Escrever notícia", "No news yet.": "Nenhuma notícia ainda.",
      "News: {title}": "Notícia: {title}", "Comments": "Comentários", "No comments yet.": "Nenhum comentário ainda.", "Your comment": "Seu comentário", "Comment": "Comentar",
      "Delete this comment?": "Excluir este comentário?", "Log in to comment": "Entre para comentar", "New comment on “{title}”": "Novo comentário em “{title}”",
      "Delete this and its comments?": "Excluir a notícia e os comentários?",
    },
  },
});
