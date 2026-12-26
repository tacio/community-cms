import {
  Action, Badge, DAY, Denied, Editor, Empty, Field, HOUR, Heading, PAGE_SIZE, Pager, Person, Prose, Select, UserError, When, adminPage, audit,
  definePlugin, excerpt, flash, found, limited, must, mustLogin, notify, page, pageNumber, paged, readForm, usersWho, type C, type Ctx,
} from "../plugin-api.ts";

interface Category { id: number; name: string; description: string; position: number; access: string }
interface Topic {
  id: number; category_id: number; user_id: number; title: string; pinned: number; locked: number; created_at: number;
  last_post_at: number; replies: number; author: string | null; category: string; access: string;
}
interface Post { id: number; topic_id: number; user_id: number; body: string; created_at: number; edited_at: number | null; deleted: number; name: string | null }

/**
 * A category is open to the roles listed in `access`: "guest" (everyone), "member", or any other role.
 * `param` holds the visitor's roles as JSON.
 */
const ALLOWED = (param: string) => `(${param} = '*' OR c.access IN (SELECT value FROM json_each(iif(${param} = '*', '[]', ${param}))))`;
const access = (ctx: Ctx) => (ctx.can("forum.moderate") ? "*" : JSON.stringify(ctx.can("forum.view") ? ctx.roles : []));

const TOPIC = `SELECT t.*, u.name AS author, c.name AS category, c.access FROM forum_topics t
  JOIN forum_categories c ON c.id = t.category_id LEFT JOIN users u ON u.id = t.user_id`;

const TopicRow = ({ ctx, topic: t, showCategory }: { ctx: Ctx; topic: Topic; showCategory?: boolean }) => (
  <li>
    <div>
      <a href={`/forum/t/${t.id}`}>{t.title}</a>{" "}
      {t.pinned ? <Badge>{ctx.t("Pinned")}</Badge> : null} {t.locked ? <Badge>{ctx.t("Closed")}</Badge> : null}<br />
      <span class="meta"><Person ctx={ctx} name={t.author} />{showCategory && ` · ${t.category}`} · <When ctx={ctx} at={t.last_post_at} /></span>
    </div>
    <span class="meta">{ctx.tn("{n} reply", "{n} replies", t.replies)}</span>
  </li>
);

async function loadCategory(ctx: Ctx, id: string | undefined): Promise<Category> {
  const cat = found(await ctx.db.prepare(`SELECT c.*, ${ALLOWED("?2")} AS ok FROM forum_categories c WHERE c.id = ?1`).bind(id ?? 0, access(ctx)).first<Category & { ok: number }>());
  if (!cat.ok) throw new Denied("forum");
  return cat;
}
async function loadTopic(ctx: Ctx, id: string | undefined): Promise<Topic> {
  const topic = found(await ctx.db.prepare(`SELECT x.*, ${ALLOWED("?2").replaceAll("c.access", "x.access")} AS ok FROM (${TOPIC} WHERE t.id = ?1) x`).bind(id ?? 0, access(ctx)).first<Topic & { ok: number }>());
  if (!topic.ok) throw new Denied("forum");
  return topic;
}

async function mustPost(ctx: Ctx): Promise<NonNullable<Ctx["user"]>> {
  const user = mustLogin(ctx);
  must(ctx, "forum.post");
  if (await limited(ctx, `forum:${user.id}`, 30, HOUR)) throw new UserError("You are posting too fast. Wait a few minutes.");
  return user;
}

/** Keeps the counters on the topic right after posts come and go. */
const recount = (ctx: Ctx, topicId: number) => ctx.db.prepare(
  `UPDATE forum_topics SET replies = (SELECT COUNT(*) - 1 FROM forum_posts WHERE topic_id = ?1),
     last_post_at = (SELECT MAX(created_at) FROM forum_posts WHERE topic_id = ?1) WHERE id = ?1`,
).bind(topicId);

export default definePlugin({
  id: "forum",
  name: "Forum",
  description: "Discussions in categories, with private areas, notifications and moderation.",
  permissions: [
    { key: "forum.view", label: "Read the forum", roles: ["guest", "member"] },
    { key: "forum.post", label: "Start topics and reply", roles: ["member"] },
    { key: "forum.moderate", label: "Moderate: pin, close, move, edit and delete anything", roles: ["moderator"] },
    { key: "forum.manage", label: "Create and edit categories", roles: ["moderator"] },
  ],
  migrations: [{
    id: "001",
    sql: [
      `CREATE TABLE forum_categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT NOT NULL, position INTEGER NOT NULL, access TEXT NOT NULL
      )`,
      `CREATE TABLE forum_topics (
        id INTEGER PRIMARY KEY AUTOINCREMENT, category_id INTEGER NOT NULL REFERENCES forum_categories(id), user_id INTEGER NOT NULL,
        title TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, locked INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, last_post_at INTEGER NOT NULL, replies INTEGER NOT NULL DEFAULT 0
      )`,
      `CREATE INDEX forum_topics_list ON forum_topics(category_id, pinned DESC, last_post_at DESC)`,
      `CREATE INDEX forum_topics_recent ON forum_topics(last_post_at)`,
      `CREATE TABLE forum_posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, topic_id INTEGER NOT NULL REFERENCES forum_topics(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, edited_at INTEGER, deleted INTEGER NOT NULL DEFAULT 0
      )`,
      `CREATE INDEX forum_posts_topic ON forum_posts(topic_id)`,
      `CREATE TABLE forum_follows (
        topic_id INTEGER NOT NULL REFERENCES forum_topics(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, PRIMARY KEY (topic_id, user_id)
      ) WITHOUT ROWID`,
      `CREATE TABLE forum_reports (
        post_id INTEGER NOT NULL REFERENCES forum_posts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, reason TEXT NOT NULL,
        created_at INTEGER NOT NULL, PRIMARY KEY (post_id, user_id)
      ) WITHOUT ROWID`,
    ],
  }],
  nav: [{ href: "/forum", label: "Forum", permission: "forum.view" }],
  adminNav: [
    { href: "/admin/forum", label: "Forum categories", permission: "forum.manage" },
    { href: "/admin/forum/reports", label: "Reported posts", permission: "forum.moderate" },
  ],

  routes(app) {
    app.use(async (c, next) => { must(c.var.ctx, "forum.view"); await next(); });

    app.get("/", async (c) => {
      const ctx = c.var.ctx;
      const [cats, recent] = await ctx.db.batch([
        ctx.db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM forum_topics t WHERE t.category_id = c.id) AS topics FROM forum_categories c WHERE ${ALLOWED("?1")} ORDER BY c.position, c.name`).bind(access(ctx)),
        ctx.db.prepare(`${TOPIC} WHERE ${ALLOWED("?1")} ORDER BY t.last_post_at DESC LIMIT 10`).bind(access(ctx)),
      ]);
      const categories = cats!.results as (Category & { topics: number })[], topics = recent!.results as Topic[];
      return page(c, { title: ctx.t("Forum") }, (
        <div class="narrow">
          <Heading title={ctx.t("Forum")} />
          {!categories.length && (
            <Empty>{ctx.can("forum.manage") ? <>{ctx.t("The forum needs a category first.")} <a href="/admin/forum">{ctx.t("Create one")}</a></> : ctx.t("There is nothing here yet.")}</Empty>
          )}
          <ul class="list">{categories.map((cat) => (
            <li><div><a href={`/forum/c/${cat.id}`}>{cat.name}</a><br /><span class="meta">{cat.description}</span></div><span class="meta">{ctx.tn("{n} topic", "{n} topics", cat.topics)}</span></li>
          ))}</ul>
          {topics.length > 0 && <section><h2>{ctx.t("Recent activity")}</h2><ul class="list">{topics.map((t) => <TopicRow ctx={ctx} topic={t} showCategory />)}</ul></section>}
        </div>
      ));
    });

    app.get("/c/:id{[0-9]+}", async (c) => {
      const ctx = c.var.ctx, cat = await loadCategory(ctx, c.req.param("id")), n = pageNumber(c);
      const { results } = await ctx.db.prepare(`${TOPIC} WHERE t.category_id = ? ORDER BY t.pinned DESC, t.last_post_at DESC LIMIT ? OFFSET ?`)
        .bind(cat.id, PAGE_SIZE + 1, (n - 1) * PAGE_SIZE).all<Topic>();
      const { rows, more } = paged(results);
      return page(c, { title: cat.name }, (
        <div class="narrow">
          <p class="crumbs"><a href="/forum">{ctx.t("Forum")}</a></p>
          <Heading title={cat.name} sub={cat.description}>
            {ctx.can("forum.post") && ctx.user ? <a class="button" href={`/forum/c/${cat.id}/new`}>{ctx.t("New topic")}</a>
              : !ctx.user && <a class="button" href={`/login?next=/forum/c/${cat.id}`}>{ctx.t("Log in to take part")}</a>}
          </Heading>
          {!rows.length && <Empty>{ctx.t("No topics yet. Start the first one.")}</Empty>}
          <ul class="list">{rows.map((t) => <TopicRow ctx={ctx} topic={t} />)}</ul>
          <Pager ctx={ctx} page={n} more={more} />
        </div>
      ));
    });

    app.get("/c/:id{[0-9]+}/new", async (c) => {
      const ctx = c.var.ctx;
      mustLogin(ctx);
      must(ctx, "forum.post");
      const cat = await loadCategory(ctx, c.req.param("id"));
      return page(c, { title: ctx.t("New topic") }, (
        <div class="narrow">
          <p class="crumbs"><a href="/forum">{ctx.t("Forum")}</a> / <a href={`/forum/c/${cat.id}`}>{cat.name}</a></p>
          <Heading title={ctx.t("New topic")} />
          <form method="post" class="stack">
            <Field label={ctx.t("Title")} name="title" required maxlength={150} />
            <Editor ctx={ctx} label={ctx.t("Message")} name="body" required />
            <button>{ctx.t("Post topic")}</button>
          </form>
        </div>
      ));
    });

    app.post("/c/:id{[0-9]+}/new", async (c) => {
      const ctx = c.var.ctx, user = await mustPost(ctx), cat = await loadCategory(ctx, c.req.param("id"));
      const f = await readForm(c), now = Date.now();
      const title = f.str("title", { required: true, max: 150 }), body = f.text("body", { required: true });
      const topic = await ctx.db.prepare("INSERT INTO forum_topics (category_id, user_id, title, created_at, last_post_at) VALUES (?, ?, ?, ?, ?) RETURNING id")
        .bind(cat.id, user.id, title, now, now).first<{ id: number }>();
      await ctx.db.batch([
        ctx.db.prepare("INSERT INTO forum_posts (topic_id, user_id, body, created_at) VALUES (?, ?, ?, ?)").bind(topic!.id, user.id, body, now),
        ctx.db.prepare("INSERT INTO forum_follows VALUES (?, ?)").bind(topic!.id, user.id),
      ]);
      return c.redirect(`/forum/t/${topic!.id}`, 303);
    });

    app.get("/t/:id{[0-9]+}", async (c) => {
      const ctx = c.var.ctx, t = await loadTopic(ctx, c.req.param("id")), n = pageNumber(c), mod = ctx.can("forum.moderate");
      const [posts, follow, cats] = await ctx.db.batch([
        ctx.db.prepare("SELECT p.*, u.name FROM forum_posts p LEFT JOIN users u ON u.id = p.user_id WHERE p.topic_id = ? ORDER BY p.id LIMIT ? OFFSET ?").bind(t.id, PAGE_SIZE + 1, (n - 1) * PAGE_SIZE),
        ctx.db.prepare("SELECT 1 FROM forum_follows WHERE topic_id = ? AND user_id = ?").bind(t.id, ctx.user?.id ?? 0),
        ctx.db.prepare("SELECT id, name FROM forum_categories WHERE ? ORDER BY position, name").bind(mod ? 1 : 0),
      ]);
      const { rows, more } = paged(posts!.results as Post[]);
      const url = `/forum/t/${t.id}`;
      return page(c, { title: t.title }, (
        <div class="narrow">
          <p class="crumbs"><a href="/forum">{ctx.t("Forum")}</a> / <a href={`/forum/c/${t.category_id}`}>{t.category}</a></p>
          <Heading title={t.title}>
            {ctx.user && <Action action={`${url}/follow`} name="on" value={follow!.results.length ? "0" : "1"} label={follow!.results.length ? ctx.t("Stop following") : ctx.t("Follow")} />}
          </Heading>
          {rows.map((p) => (
            <div class="post" id={`p${p.id}`}>
              <p class="meta">
                <Person ctx={ctx} name={p.name} /> · <a href={`${url}/p/${p.id}`}><When ctx={ctx} at={p.created_at} /></a>
                {p.edited_at && !p.deleted ? ` · ${ctx.t("edited")}` : ""}
              </p>
              {p.deleted ? <p class="meta">{ctx.t("This message was removed.")}</p> : <Prose text={p.body} />}
              {ctx.user && !p.deleted && (
                <div class="post-actions">
                  {(mod || (p.user_id === ctx.user.id && !t.locked)) && (
                    <><a href={`/forum/p/${p.id}/edit`}>{ctx.t("Edit")}</a> <Action action={`/forum/p/${p.id}/delete`} label={ctx.t("Delete")} kind="link" confirm={ctx.t("Delete this message?")} /></>
                  )}
                  {p.user_id !== ctx.user.id && !mod && <a href={`/forum/p/${p.id}/report`}>{ctx.t("Report")}</a>}
                </div>
              )}
            </div>
          ))}
          <Pager ctx={ctx} page={n} more={more} />
          {t.locked ? <p class="flash">{ctx.t("This topic is closed.")}</p> : null}
          {ctx.user ? (ctx.can("forum.post") && (!t.locked || mod) && (
            <form method="post" class="stack" id="reply"><Editor ctx={ctx} label={ctx.t("Your reply")} name="body" required rows={5} /><button>{ctx.t("Reply")}</button></form>
          )) : <p><a href={`/login?next=${url}`}>{ctx.t("Log in to take part")}</a></p>}
          {mod && (
            <section class="panel">
              <h2>{ctx.t("Moderation")}</h2>
              <div class="actions">
                <Action action={`${url}/pin`} name="on" value={t.pinned ? "0" : "1"} label={t.pinned ? ctx.t("Unpin") : ctx.t("Pin to the top")} />
                <Action action={`${url}/lock`} name="on" value={t.locked ? "0" : "1"} label={t.locked ? ctx.t("Reopen") : ctx.t("Close topic")} />
                <Action action={`${url}/delete`} label={ctx.t("Delete topic")} kind="danger" confirm={ctx.t("Delete this topic and all its replies?")} />
              </div>
              <form method="post" action={`${url}/move`} class="filters">
                <select name="category" aria-label={ctx.t("Category")}>{(cats!.results as Category[]).map((x) => <option value={x.id} selected={x.id === t.category_id}>{x.name}</option>)}</select>
                <button class="secondary">{ctx.t("Move")}</button>
              </form>
            </section>
          )}
        </div>
      ));
    });

    /** Address of a post, on the right page of its topic. */
    const postUrl = async (ctx: Ctx, topicId: number, postId: number) => {
      const row = await ctx.db.prepare("SELECT COUNT(*) AS n FROM forum_posts WHERE topic_id = ? AND id < ?").bind(topicId, postId).first<{ n: number }>();
      const n = Math.floor(row!.n / PAGE_SIZE) + 1;
      return `/forum/t/${topicId}${n > 1 ? `?page=${n}` : ""}#p${postId}`;
    };
    app.get("/t/:id{[0-9]+}/p/:post{[0-9]+}", async (c) => c.redirect(await postUrl(c.var.ctx, Number(c.req.param("id")), Number(c.req.param("post")))));

    app.post("/t/:id{[0-9]+}", async (c) => {
      const ctx = c.var.ctx, user = await mustPost(ctx), t = await loadTopic(ctx, c.req.param("id"));
      if (t.locked && !ctx.can("forum.moderate")) throw new UserError("This topic is closed.");
      const body = (await readForm(c)).text("body", { required: true });
      const post = await ctx.db.prepare("INSERT INTO forum_posts (topic_id, user_id, body, created_at) VALUES (?, ?, ?, ?) RETURNING id")
        .bind(t.id, user.id, body, Date.now()).first<{ id: number }>();
      const [, , followers] = await ctx.db.batch([
        recount(ctx, t.id),
        ctx.db.prepare("INSERT OR IGNORE INTO forum_follows VALUES (?, ?)").bind(t.id, user.id),
        // Leaves out people who lost access to a private category since they followed.
        ctx.db.prepare(
          `SELECT user_id FROM forum_follows WHERE topic_id = ?1 AND (?2 IN ('guest', 'member') OR user_id IN (
             SELECT ur.user_id FROM user_roles ur WHERE ur.role_id = ?2
               OR EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role_id = ur.role_id AND rp.permission IN ('*', 'forum.moderate'))))`,
        ).bind(t.id, t.access),
      ]);
      await notify(ctx, (followers!.results as { user_id: number }[]).map((r) => r.user_id), { text: "New reply in “{title}”", vars: { title: t.title }, url: `/forum/t/${t.id}`, email: true });
      return c.redirect(await postUrl(ctx, t.id, post!.id), 303);
    });

    app.post("/t/:id{[0-9]+}/follow", async (c) => {
      const ctx = c.var.ctx, user = mustLogin(ctx), t = await loadTopic(ctx, c.req.param("id"));
      await ctx.db.prepare((await readForm(c)).bool("on") ? "INSERT OR IGNORE INTO forum_follows VALUES (?, ?)" : "DELETE FROM forum_follows WHERE topic_id = ? AND user_id = ?").bind(t.id, user.id).run();
      return c.redirect(`/forum/t/${t.id}`, 303);
    });

    app.post("/t/:id{[0-9]+}/:action{pin|lock|move|delete}", async (c) => {
      const ctx = c.var.ctx, action = c.req.param("action");
      must(ctx, "forum.moderate");
      const t = await loadTopic(ctx, c.req.param("id"));
      await audit(ctx, `forum.${action}`, t.title);
      if (action === "delete") {
        await ctx.db.prepare("DELETE FROM forum_topics WHERE id = ?").bind(t.id).run();
        return c.redirect(`/forum/c/${t.category_id}`, 303);
      }
      const f = await readForm(c);
      if (action === "move") {
        await ctx.db.prepare("UPDATE forum_topics SET category_id = ? WHERE id = ?").bind((await loadCategory(ctx, f.str("category"))).id, t.id).run();
      } else {
        await ctx.db.prepare(`UPDATE forum_topics SET ${action === "pin" ? "pinned" : "locked"} = ? WHERE id = ?`).bind(Number(f.bool("on")), t.id).run();
      }
      return c.redirect(`/forum/t/${t.id}`, 303);
    });

    // ----- Single messages -----

    const loadPost = async (c: C): Promise<[Post, Topic]> => {
      const ctx = c.var.ctx;
      const p = found(await ctx.db.prepare("SELECT * FROM forum_posts WHERE id = ? AND deleted = 0").bind(c.req.param("id")).first<Post>());
      return [p, await loadTopic(ctx, String(p.topic_id))];
    };
    const mustOwn = (ctx: Ctx, p: Post, t: Topic) => {
      const user = mustLogin(ctx);
      if (!ctx.can("forum.moderate") && (p.user_id !== user.id || t.locked || !ctx.can("forum.post"))) throw new Denied("forum.moderate");
    };

    app.get("/p/:id{[0-9]+}/edit", async (c) => {
      const ctx = c.var.ctx, [p, t] = await loadPost(c);
      mustOwn(ctx, p, t);
      return page(c, { title: ctx.t("Edit") }, (
        <div class="narrow"><Heading title={ctx.t("Edit")} sub={t.title} /><form method="post" class="stack"><Editor ctx={ctx} label={ctx.t("Message")} name="body" value={p.body} required /><button>{ctx.t("Save")}</button></form></div>
      ));
    });
    app.post("/p/:id{[0-9]+}/edit", async (c) => {
      const ctx = c.var.ctx, [p, t] = await loadPost(c);
      mustOwn(ctx, p, t);
      await ctx.db.prepare("UPDATE forum_posts SET body = ?, edited_at = ? WHERE id = ?").bind((await readForm(c)).text("body", { required: true }), Date.now(), p.id).run();
      if (p.user_id !== ctx.user!.id) await audit(ctx, "forum.edit", t.title);
      return c.redirect(await postUrl(ctx, t.id, p.id), 303);
    });
    app.post("/p/:id{[0-9]+}/delete", async (c) => {
      const ctx = c.var.ctx, [p, t] = await loadPost(c);
      mustOwn(ctx, p, t);
      // Leaves a mark in the discussion, but the text is gone.
      await ctx.db.batch([
        ctx.db.prepare("UPDATE forum_posts SET deleted = 1, body = '' WHERE id = ?").bind(p.id),
        ctx.db.prepare("DELETE FROM forum_reports WHERE post_id = ?").bind(p.id),
      ]);
      if (p.user_id !== ctx.user!.id) await audit(ctx, "forum.remove", t.title);
      return c.redirect(await postUrl(ctx, t.id, p.id), 303);
    });

    app.get("/p/:id{[0-9]+}/report", async (c) => {
      const ctx = c.var.ctx, [p] = await loadPost(c);
      mustLogin(ctx);
      return page(c, { title: ctx.t("Report") }, (
        <div class="narrow">
          <Heading title={ctx.t("Report a message")} sub={ctx.t("Only the moderators see this.")} />
          <blockquote>{excerpt(p.body)}</blockquote>
          <form method="post" class="stack"><Field label={ctx.t("What is wrong?")} name="reason" required /><button>{ctx.t("Send report")}</button></form>
        </div>
      ));
    });
    app.post("/p/:id{[0-9]+}/report", async (c) => {
      const ctx = c.var.ctx, user = mustLogin(ctx), [p, t] = await loadPost(c);
      if (await limited(ctx, `report:${user.id}`, 10, DAY)) throw new UserError("Too many attempts. Wait a few minutes and try again.");
      await ctx.db.prepare("INSERT OR REPLACE INTO forum_reports VALUES (?, ?, ?, ?)").bind(p.id, user.id, (await readForm(c)).str("reason", { required: true }), Date.now()).run();
      await notify(ctx, await usersWho(ctx, "forum.moderate"), { text: "A message was reported in “{title}”", vars: { title: t.title }, url: "/admin/forum/reports" });
      flash(c, ctx.t("Thank you. The moderators will look at it."));
      return c.redirect(await postUrl(ctx, t.id, p.id), 303);
    });
  },

  admin(app) {
    app.get("/reports", async (c) => {
      const ctx = c.var.ctx;
      must(ctx, "forum.moderate");
      const { results } = await ctx.db.prepare(
        `SELECT r.*, p.body, p.topic_id, t.title, a.name AS author, u.name AS reporter FROM forum_reports r JOIN forum_posts p ON p.id = r.post_id
         JOIN forum_topics t ON t.id = p.topic_id LEFT JOIN users a ON a.id = p.user_id LEFT JOIN users u ON u.id = r.user_id ORDER BY r.created_at DESC LIMIT 100`,
      ).all<{ post_id: number; topic_id: number; body: string; title: string; author: string; reporter: string; reason: string; created_at: number }>();
      return adminPage(c, { title: ctx.t("Reported posts") }, (
        <>
          <Heading title={ctx.t("Reported posts")} />
          {!results.length && <Empty>{ctx.t("No reports.")}</Empty>}
          {results.map((r) => (
            <div class="post">
              <p><strong>{r.reason}</strong> <span class="meta"><Person ctx={ctx} name={r.reporter} /> · <When ctx={ctx} at={r.created_at} /></span></p>
              <blockquote>{excerpt(r.body, 400)}</blockquote>
              <p class="meta"><Person ctx={ctx} name={r.author} /> · <a href={`/forum/t/${r.topic_id}/p/${r.post_id}`}>{r.title}</a></p>
              <div class="actions">
                <Action action={`/forum/p/${r.post_id}/delete`} label={ctx.t("Remove message")} kind="danger" />
                <Action action={`/admin/forum/reports/${r.post_id}/dismiss`} label={ctx.t("Dismiss")} />
              </div>
            </div>
          ))}
        </>
      ));
    });
    app.post("/reports/:id{[0-9]+}/dismiss", async (c) => {
      const ctx = c.var.ctx;
      must(ctx, "forum.moderate");
      await ctx.db.prepare("DELETE FROM forum_reports WHERE post_id = ?").bind(c.req.param("id")).run();
      return c.redirect("/admin/forum/reports", 303);
    });

    const CategoryForm = ({ ctx, cat, roles }: { ctx: Ctx; cat?: Category; roles: { id: string; name: string }[] }) => (
      <form method="post" action={cat ? `/admin/forum/${cat.id}` : "/admin/forum"} class="stack narrow-form">
        <Field label={ctx.t("Name")} name="name" value={cat?.name} required maxlength={80} />
        <Field label={ctx.t("Description")} name="description" value={cat?.description} />
        <Select label={ctx.t("Who can see and post")} name="access" value={cat?.access ?? "guest"} help={ctx.t("Moderators can always see every category.")}
          options={[["guest", ctx.t("Everyone")], ["member", ctx.t("Members")], ...roles.map((r): [string, string] => [r.id, ctx.t("Only the role {role}", { role: r.name })])]} />
        <Field label={ctx.t("Position")} name="position" type="number" min={0} value={cat?.position ?? 0} />
        <button>{ctx.t("Save")}</button>
      </form>
    );
    const roles = async (ctx: Ctx) => (await ctx.db.prepare("SELECT id, name FROM roles WHERE id NOT IN ('guest', 'member') ORDER BY name").all<{ id: string; name: string }>()).results;

    app.get("/", async (c) => {
      const ctx = c.var.ctx;
      must(ctx, "forum.manage");
      const { results } = await ctx.db.prepare("SELECT * FROM forum_categories ORDER BY position, name").all<Category>();
      const all = await roles(ctx);
      const who = (a: string) => (a === "guest" ? ctx.t("Everyone") : a === "member" ? ctx.t("Members") : (all.find((r) => r.id === a)?.name ?? a));
      return adminPage(c, { title: ctx.t("Forum categories") }, (
        <>
          <Heading title={ctx.t("Forum categories")} />
          <ul class="list">{results.map((cat) => <li><div><a href={`/admin/forum/${cat.id}`}>{cat.name}</a><br /><span class="meta">{cat.description}</span></div><span class="meta">{who(cat.access)}</span></li>)}</ul>
          <section><h2>{ctx.t("New category")}</h2><CategoryForm ctx={ctx} roles={all} /></section>
        </>
      ));
    });
    app.get("/:id{[0-9]+}", async (c) => {
      const ctx = c.var.ctx;
      must(ctx, "forum.manage");
      const cat = found(await ctx.db.prepare("SELECT * FROM forum_categories WHERE id = ?").bind(c.req.param("id")).first<Category>());
      return adminPage(c, { title: cat.name }, (
        <>
          <Heading title={cat.name}><Action action={`/admin/forum/${cat.id}/delete`} label={ctx.t("Delete")} kind="danger" confirm={ctx.t("Delete this category?")} /></Heading>
          <CategoryForm ctx={ctx} cat={cat} roles={await roles(ctx)} />
        </>
      ));
    });

    const save = async (c: C, id: number | null) => {
      const ctx = c.var.ctx;
      must(ctx, "forum.manage");
      const f = await readForm(c);
      const name = f.str("name", { required: true, max: 80 });
      const values = [name, f.str("description"), f.int("position") ?? 0, f.oneOf("access", ["guest", "member", ...(await roles(ctx)).map((r) => r.id)])];
      if (id) await ctx.db.prepare("UPDATE forum_categories SET name = ?, description = ?, position = ?, access = ? WHERE id = ?").bind(...values, id).run();
      else await ctx.db.prepare("INSERT INTO forum_categories (name, description, position, access) VALUES (?, ?, ?, ?)").bind(...values).run();
      await audit(ctx, "forum.category", name);
      return c.redirect("/admin/forum", 303);
    };
    app.post("/", (c) => save(c, null));
    app.post("/:id{[0-9]+}", (c) => save(c, Number(c.req.param("id"))));
    app.post("/:id{[0-9]+}/delete", async (c) => {
      const ctx = c.var.ctx;
      must(ctx, "forum.manage");
      const { meta } = await ctx.db.prepare("DELETE FROM forum_categories WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM forum_topics WHERE category_id = ?1)").bind(c.req.param("id")).run();
      if (!meta.changes) throw new UserError("Move or delete the topics in this category first.");
      return c.redirect("/admin/forum", 303);
    });
  },

  home: {
    column: "main",
    async render(ctx) {
      const { results } = await ctx.db.prepare(`${TOPIC} WHERE ${ALLOWED("?1")} ORDER BY t.last_post_at DESC LIMIT 5`).bind(access(ctx)).all<Topic>();
      if (!results.length) return null;
      return <section class="block"><h2><a href="/forum">{ctx.t("In the forum")}</a></h2><ul class="list">{results.map((t) => <TopicRow ctx={ctx} topic={t} showCategory />)}</ul></section>;
    },
  },
  async search(ctx, q) {
    const { results } = await ctx.db.prepare(
      `SELECT t.id, t.title, p.id AS post, p.body FROM forum_posts p JOIN forum_topics t ON t.id = p.topic_id JOIN forum_categories c ON c.id = t.category_id
       WHERE ${ALLOWED("?1")} AND p.deleted = 0 AND (instr(lower(p.body), lower(?2)) OR instr(lower(t.title), lower(?2))) GROUP BY t.id ORDER BY t.last_post_at DESC LIMIT 10`,
    ).bind(access(ctx), q).all<{ id: number; title: string; post: number; body: string }>();
    return results.map((r) => ({ title: r.title, url: `/forum/t/${r.id}/p/${r.post}`, kind: "Forum", excerpt: excerpt(r.body) }));
  },
  async todo(ctx) {
    if (!ctx.can("forum.moderate")) return [];
    const row = await ctx.db.prepare("SELECT COUNT(DISTINCT post_id) AS n FROM forum_reports").first<{ n: number }>();
    return [{ label: "Reported posts", count: row!.n, href: "/admin/forum/reports" }];
  },
  on: {
    async "user.deleted"(ctx, { userId }) {
      await ctx.db.batch([
        ctx.db.prepare("DELETE FROM forum_follows WHERE user_id = ?").bind(userId),
        ctx.db.prepare("DELETE FROM forum_reports WHERE user_id = ?").bind(userId),
      ]);
    },
  },
  locales: {
    "pt-BR": {
      "Forum": "Fórum", "Discussions in categories, with private areas, notifications and moderation.": "Conversas em categorias, com áreas privadas, notificações e moderação.",
      "Read the forum": "Ler o fórum", "Start topics and reply": "Criar tópicos e responder", "Moderate: pin, close, move, edit and delete anything": "Moderar: fixar, fechar, mover, editar e excluir qualquer coisa",
      "Create and edit categories": "Criar e editar categorias", "Forum categories": "Categorias do fórum", "Reported posts": "Mensagens denunciadas", "Pinned": "Fixado", "Closed": "Fechado",
      "{n} reply": "{n} resposta", "{n} replies": "{n} respostas", "{n} topic": "{n} tópico", "{n} topics": "{n} tópicos", "The forum needs a category first.": "O fórum precisa de uma categoria primeiro.", "Create one": "Criar uma",
      "Recent activity": "Atividade recente", "New topic": "Novo tópico", "Log in to take part": "Entre para participar", "No topics yet. Start the first one.": "Nenhum tópico ainda. Comece o primeiro.",
      "Post topic": "Publicar tópico", "Follow": "Seguir", "Stop following": "Deixar de seguir", "edited": "editada", "This message was removed.": "Esta mensagem foi removida.", "Delete this message?": "Excluir esta mensagem?",
      "Report": "Denunciar", "This topic is closed.": "Este tópico está fechado.", "Your reply": "Sua resposta", "Reply": "Responder", "Moderation": "Moderação", "Unpin": "Desafixar", "Pin to the top": "Fixar no topo",
      "Reopen": "Reabrir", "Close topic": "Fechar tópico", "Delete topic": "Excluir tópico", "Delete this topic and all its replies?": "Excluir este tópico e todas as respostas?", "Category": "Categoria", "Move": "Mover",
      "New reply in “{title}”": "Nova resposta em “{title}”", "Report a message": "Denunciar uma mensagem", "Only the moderators see this.": "Só a moderação vê isto.", "What is wrong?": "O que há de errado?", "Send report": "Enviar denúncia",
      "A message was reported in “{title}”": "Uma mensagem foi denunciada em “{title}”", "Thank you. The moderators will look at it.": "Obrigado. A moderação vai analisar.", "No reports.": "Nenhuma denúncia.",
      "Remove message": "Remover mensagem", "Dismiss": "Descartar", "Who can see and post": "Quem pode ver e publicar", "Moderators can always see every category.": "A moderação sempre vê todas as categorias.",
      "Only the role {role}": "Só o papel {role}", "Position": "Posição", "New category": "Nova categoria", "Delete this category?": "Excluir esta categoria?",
      "Move or delete the topics in this category first.": "Mova ou exclua antes os tópicos desta categoria.", "In the forum": "No fórum",
    },
  },
});
