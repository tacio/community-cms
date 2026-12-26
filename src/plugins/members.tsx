import {
  Check, Empty, Field, Heading, PAGE_SIZE, Pager, Prose, TextArea, definePlugin, flash, found, must, mustLogin, page, pageNumber, paged, readForm, safeUrl,
} from "../plugin-api.ts";

interface Profile { user_id: number; visible: number; headline: string; bio: string; contact: string; link: string; name: string }

export default definePlugin({
  id: "members",
  name: "Members",
  description: "A directory of members who choose to appear in it.",
  permissions: [{ key: "members.view", label: "See the member directory", roles: ["member"] }],
  migrations: [{
    id: "001",
    sql: [`CREATE TABLE member_profiles (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, visible INTEGER NOT NULL,
      headline TEXT NOT NULL, bio TEXT NOT NULL, contact TEXT NOT NULL, link TEXT NOT NULL
    )`],
  }],
  nav: [{ href: "/members", label: "Members", permission: "members.view" }],

  routes(app) {
    app.get("/", async (c) => {
      const ctx = c.var.ctx, n = pageNumber(c), q = (c.req.query("q") ?? "").trim().slice(0, 80);
      must(ctx, "members.view");
      const { results } = await ctx.db.prepare(
        `SELECT m.*, u.name FROM member_profiles m JOIN users u ON u.id = m.user_id WHERE m.visible = 1 AND u.status = 'active'
           AND (?1 = '' OR instr(lower(u.name), lower(?1)) OR instr(lower(m.headline), lower(?1))) ORDER BY u.name COLLATE NOCASE LIMIT ?2 OFFSET ?3`,
      ).bind(q, PAGE_SIZE + 1, (n - 1) * PAGE_SIZE).all<Profile>();
      const { rows, more } = paged(results);
      return page(c, { title: ctx.t("Members") }, (
        <div class="narrow">
          <Heading title={ctx.t("Members")}>{ctx.user && <a class="button secondary" href="/members/me">{ctx.t("My profile")}</a>}</Heading>
          <form class="filters" method="get"><input type="search" name="q" value={q} aria-label={ctx.t("Search")} /><button class="secondary">{ctx.t("Search")}</button></form>
          {!rows.length && <Empty>{q ? ctx.t("Nobody matches.") : ctx.t("Nobody is listed yet. Members appear here when they turn it on in their profile.")}</Empty>}
          <ul class="list">{rows.map((m) => <li><div><a href={`/members/${m.user_id}`}>{m.name}</a><br /><span class="meta">{m.headline}</span></div></li>)}</ul>
          <Pager ctx={ctx} page={n} more={more} query={`q=${encodeURIComponent(q)}&`} />
        </div>
      ));
    });

    app.get("/me", async (c) => {
      const ctx = c.var.ctx, user = mustLogin(ctx);
      const p = await ctx.db.prepare("SELECT * FROM member_profiles WHERE user_id = ?").bind(user.id).first<Profile>();
      return page(c, { title: ctx.t("My profile") }, (
        <div class="narrow">
          <Heading title={ctx.t("My profile")} sub={user.name} />
          <form method="post" class="stack">
            <Check label={ctx.t("Show me in the member directory")} name="visible" checked={Boolean(p?.visible)} help={ctx.t("Only people who can see the directory see your profile.")} />
            <Field label={ctx.t("What you do, in one line")} name="headline" value={p?.headline} maxlength={120} />
            <TextArea label={ctx.t("About you")} name="bio" value={p?.bio} />
            <Field label={ctx.t("How to reach you")} name="contact" value={p?.contact} help={ctx.t("Optional. Phone or email you want to share.")} />
            <Field label={ctx.t("Website")} name="link" type="url" value={p?.link} placeholder="https://" />
            <button>{ctx.t("Save")}</button>
          </form>
        </div>
      ));
    });
    app.post("/me", async (c) => {
      const ctx = c.var.ctx, user = mustLogin(ctx), f = await readForm(c);
      await ctx.db.prepare("INSERT OR REPLACE INTO member_profiles VALUES (?, ?, ?, ?, ?, ?)")
        .bind(user.id, Number(f.bool("visible")), f.str("headline", { max: 120 }), f.str("bio", { max: 2000 }), f.str("contact"), safeUrl(f.str("link", { max: 300 }))).run();
      flash(c, ctx.t("Saved."));
      return c.redirect("/members/me", 303);
    });

    app.get("/:id{[0-9]+}", async (c) => {
      const ctx = c.var.ctx;
      must(ctx, "members.view");
      const m = found(await ctx.db.prepare("SELECT m.*, u.name FROM member_profiles m JOIN users u ON u.id = m.user_id WHERE m.user_id = ? AND m.visible = 1 AND u.status = 'active'").bind(c.req.param("id")).first<Profile>());
      return page(c, { title: m.name }, (
        <div class="narrow">
          <p class="crumbs"><a href="/members">{ctx.t("Members")}</a></p>
          <Heading title={m.name} sub={m.headline} />
          {m.bio && <Prose text={m.bio} />}
          {m.contact && <p>{m.contact}</p>}
          {m.link && <p><a href={m.link} rel="noopener nofollow">{m.link}</a></p>}
        </div>
      ));
    });
  },

  on: {
    async "user.deleted"(ctx, { userId }) {
      await ctx.db.prepare("DELETE FROM member_profiles WHERE user_id = ?").bind(userId).run();
    },
  },
  locales: {
    "pt-BR": {
      "A directory of members who choose to appear in it.": "Uma lista dos membros que escolhem aparecer nela.", "See the member directory": "Ver a lista de membros", "My profile": "Meu perfil",
      "Nobody is listed yet. Members appear here when they turn it on in their profile.": "Ninguém na lista ainda. Os membros aparecem aqui quando ativam essa opção no perfil.",
      "Show me in the member directory": "Mostrar-me na lista de membros", "Only people who can see the directory see your profile.": "Só quem pode ver a lista vê o seu perfil.", "What you do, in one line": "O que você faz, em uma linha",
      "About you": "Sobre você", "How to reach you": "Como falar com você", "Optional. Phone or email you want to share.": "Opcional. Telefone ou email que você queira compartilhar.", "Website": "Site",
    },
  },
});
