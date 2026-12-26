import {
  Action, Badge, Empty, Field, HOUR, Heading, Honeypot, PAGE_SIZE, Pager, TextArea, UserError, When, adminPage, clientIp, definePlugin, flash, limited, must, notify,
  page, pageNumber, paged, readForm, usersWho,
} from "../plugin-api.ts";

interface Message { id: number; name: string; email: string; body: string; created_at: number; done: number }

export default definePlugin({
  id: "contact",
  name: "Contact",
  description: "A contact form for visitors, with an inbox for the team.",
  permissions: [{ key: "contact.manage", label: "Read and handle contact messages", roles: ["moderator"] }],
  settings: [{ key: "intro", label: "Text above the form", type: "text", default: "" }],
  migrations: [{
    id: "001",
    sql: [`CREATE TABLE contact_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0
    )`],
  }],
  nav: [{ href: "/contact", label: "Contact" }],
  adminNav: [{ href: "/admin/contact", label: "Messages", permission: "contact.manage" }],

  routes(app) {
    app.get("/", (c) => {
      const ctx = c.var.ctx;
      return page(c, { title: ctx.t("Contact") }, (
        <div class="narrow">
          <Heading title={ctx.t("Contact")} sub={ctx.setting("contact.intro") || undefined} />
          <form method="post" class="stack">
            <Field label={ctx.t("Your name")} name="name" value={ctx.user?.name} required maxlength={80} autocomplete="name" />
            <Field label={ctx.t("Email")} name="email" type="email" value={ctx.user?.email} required autocomplete="email" />
            <TextArea label={ctx.t("Message")} name="body" rows={6} required /><Honeypot />
            <button>{ctx.t("Send message")}</button>
          </form>
        </div>
      ));
    });
    app.post("/", async (c) => {
      const ctx = c.var.ctx, f = await readForm(c);
      if (await limited(ctx, `contact:${clientIp(c)}`, 5, HOUR)) throw new UserError("Too many attempts. Wait a few minutes and try again.");
      if (!f.str("website")) {
        const name = f.str("name", { required: true, max: 80 });
        await ctx.db.prepare("INSERT INTO contact_messages (name, email, body, created_at) VALUES (?, ?, ?, ?)").bind(name, f.email(), f.str("body", { required: true, max: 2000 }), Date.now()).run();
        await notify(ctx, await usersWho(ctx, "contact.manage"), { text: "New message from {name}", vars: { name }, url: "/admin/contact", email: true });
      }
      flash(c, ctx.t("Thank you! We got your message."));
      return c.redirect("/contact", 303);
    });
  },

  admin(app) {
    app.use(async (c, next) => { must(c.var.ctx, "contact.manage"); await next(); });
    app.get("/", async (c) => {
      const ctx = c.var.ctx, n = pageNumber(c);
      const { results } = await ctx.db.prepare("SELECT * FROM contact_messages ORDER BY done, id DESC LIMIT ? OFFSET ?").bind(PAGE_SIZE + 1, (n - 1) * PAGE_SIZE).all<Message>();
      const { rows, more } = paged(results);
      return adminPage(c, { title: ctx.t("Messages") }, (
        <>
          <Heading title={ctx.t("Messages")} />
          {!rows.length && <Empty>{ctx.t("No messages.")}</Empty>}
          {rows.map((m) => (
            <div class="post">
              <p><strong>{m.name}</strong> <a href={`mailto:${m.email}`}>{m.email}</a> <span class="meta"><When ctx={ctx} at={m.created_at} /></span> {m.done ? <Badge tone="good">{ctx.t("Handled")}</Badge> : null}</p>
              <p class="plain">{m.body}</p>
              <div class="actions">
                <Action action={`/admin/contact/${m.id}/done`} name="on" value={m.done ? "0" : "1"} label={m.done ? ctx.t("Mark as open") : ctx.t("Mark as handled")} />
                <Action action={`/admin/contact/${m.id}/delete`} label={ctx.t("Delete")} kind="link" confirm={ctx.t("Delete this message?")} />
              </div>
            </div>
          ))}
          <Pager ctx={ctx} page={n} more={more} />
        </>
      ));
    });
    app.post("/:id{[0-9]+}/done", async (c) => {
      await c.var.ctx.db.prepare("UPDATE contact_messages SET done = ? WHERE id = ?").bind(Number((await readForm(c)).bool("on")), c.req.param("id")).run();
      return c.redirect("/admin/contact", 303);
    });
    app.post("/:id{[0-9]+}/delete", async (c) => {
      await c.var.ctx.db.prepare("DELETE FROM contact_messages WHERE id = ?").bind(c.req.param("id")).run();
      return c.redirect("/admin/contact", 303);
    });
  },
  async todo(ctx) {
    if (!ctx.can("contact.manage")) return [];
    const row = await ctx.db.prepare("SELECT COUNT(*) AS n FROM contact_messages WHERE done = 0").first<{ n: number }>();
    return [{ label: "New messages", count: row!.n, href: "/admin/contact" }];
  },
  locales: {
    "pt-BR": {
      "Contact": "Contato", "A contact form for visitors, with an inbox for the team.": "Um formulário de contato para visitantes, com caixa de entrada para a equipe.", "Read and handle contact messages": "Ler e tratar mensagens de contato",
      "Text above the form": "Texto acima do formulário", "Messages": "Mensagens", "New messages": "Mensagens novas", "Send message": "Enviar mensagem", "New message from {name}": "Nova mensagem de {name}",
      "Thank you! We got your message.": "Obrigado! Recebemos sua mensagem.", "No messages.": "Nenhuma mensagem.", "Handled": "Tratada", "Mark as open": "Marcar como aberta", "Mark as handled": "Marcar como tratada",
    },
  },
});
