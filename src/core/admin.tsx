import { Hono } from "hono";
import { eraseUser } from "./account.tsx";
import { createLink, mayInviteAs } from "./auth.tsx";
import { emit, saveSettings } from "./context.ts";
import { deleteFile, fileUrl, type FileRow } from "./files.ts";
import { canEmail, notify, sendMail } from "./notify.ts";
import { covers, mustKeepAnAdmin, mustOutrank, rolePermissions } from "./rbac.ts";
import { allPermissions, coreSettings, plugins as allPlugins } from "./registry.ts";
import { validTimeZone } from "./time.ts";
import type { App, AppEnv, C, SettingDef, User } from "./types.ts";
import {
  Action, Badge, Check, Empty, Field, Heading, Pager, PermissionPicker, Person, Select, SettingFields, When, adminNav, adminPage, flash, paged,
} from "./ui.tsx";
import { DAY, Denied, Form, PAGE_SIZE, UserError, audit, found, must, pageNumber, readForm, slugify } from "./util.ts";

interface Role { id: string; name: string; description: string; system: number }

const mustAny = (c: C, ...permissions: string[]) => {
  if (!permissions.some((p) => c.var.ctx.can(p))) throw new Denied(permissions[0]);
};

const statusTone = { active: "good", pending: "warn", unverified: "warn", suspended: "bad", deleted: undefined } as const;
const statusLabel = { active: "Active", pending: "Waiting for approval", unverified: "Email not confirmed", suspended: "Suspended", deleted: "Deleted" };

function readSettings(f: Form, defs: SettingDef[], prefix = ""): Record<string, unknown> {
  return Object.fromEntries(defs.map((d) => {
    const name = prefix + d.key;
    if (d.type === "bool") return [name, f.bool(name)];
    if (d.type === "number") return [name, f.int(name) ?? d.default];
    if (d.type === "select") return [name, f.oneOf(name, d.options!.map(([v]) => v))];
    if (d.type === "color") {
      const color = f.str(name);
      if (!/^#[0-9a-f]{6}$/i.test(color)) throw new UserError("Choose a color.");
      return [name, color];
    }
    if (d.type === "image") {
      const path = f.str(name, { max: 400 });
      if (path && !/^\/(?!\/)/.test(path)) throw new UserError("Images must be uploaded here, with an address that starts with /files/.");
      return [name, path];
    }
    return [name, d.type === "markdown" ? f.text(name) : f.str(name, { required: d.required, max: 300 })];
  }));
}

export function adminRoutes(root: App): void {
  const app = new Hono<AppEnv>();

  app.get("/", async (c) => {
    const ctx = c.var.ctx;
    const nav = adminNav(ctx);
    if (!nav.length) throw new Denied("admin");
    const todo = (await Promise.all(ctx.plugins.map((p) => p.todo?.(ctx) ?? []))).flat();
    if (ctx.can("users.approve")) {
      const row = await ctx.db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'pending'").first<{ n: number }>();
      todo.unshift({ label: "People waiting for approval", count: row!.n, href: "/admin/users?status=pending" });
    }
    const open = todo.filter((i) => i.count > 0);
    return adminPage(c, { title: ctx.t("Overview") }, (
      <>
        <Heading title={ctx.t("Overview")} />
        {open.length ? (
          <ul class="list">{open.map((i) => <li><a href={i.href}>{ctx.t(i.label)}</a><Badge tone="warn">{i.count}</Badge></li>)}</ul>
        ) : <Empty>{ctx.t("Nothing needs your attention.")}</Empty>}
      </>
    ));
  });

  // ----- People -----

  app.get("/users", async (c) => {
    const ctx = c.var.ctx;
    mustAny(c, "users.view", "users.manage", "users.approve");
    const status = c.req.query("status") ?? "", q = (c.req.query("q") ?? "").trim().slice(0, 100), n = pageNumber(c);
    const [users, roles] = await ctx.db.batch([
      ctx.db.prepare(
        `SELECT u.id, u.name, u.email, u.status, u.created_at,
           (SELECT group_concat(r.name, ', ') FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id) AS roles
         FROM users u WHERE u.status != 'deleted' AND (?1 = '' OR u.status = ?1)
           AND (?2 = '' OR instr(lower(u.name), lower(?2)) OR instr(lower(u.email), lower(?2)))
         ORDER BY u.id DESC LIMIT ?3 OFFSET ?4`,
      ).bind(status, q, PAGE_SIZE + 1, (n - 1) * PAGE_SIZE),
      ctx.db.prepare("SELECT * FROM roles WHERE id NOT IN ('guest', 'member') ORDER BY name"),
    ]);
    const { rows, more } = paged(users!.results as (User & { roles: string | null })[]);
    const invitable = ctx.can("roles.assign") ? (roles!.results as Role[]) : [];
    return adminPage(c, { title: ctx.t("People") }, (
      <>
        <Heading title={ctx.t("People")} />
        <form class="filters" method="get">
          <input name="q" type="search" value={q} placeholder={ctx.t("Name or email")} aria-label={ctx.t("Name or email")} />
          <select name="status" aria-label={ctx.t("Status")}>
            <option value="">{ctx.t("Everyone")}</option>
            {(["active", "pending", "unverified", "suspended"] as const).map((s) => <option value={s} selected={s === status}>{ctx.t(statusLabel[s])}</option>)}
          </select>
          <button class="secondary">{ctx.t("Filter")}</button>
        </form>
        {!rows.length ? <Empty>{ctx.t("Nobody matches.")}</Empty> : (
          <div class="table"><table>
            <thead><tr><th>{ctx.t("Name")}</th><th>{ctx.t("Roles")}</th><th>{ctx.t("Status")}</th><th>{ctx.t("Since")}</th></tr></thead>
            <tbody>
              {rows.map((u) => (
                <tr>
                  <td><a href={`/admin/users/${u.id}`}>{u.name}</a><br /><span class="meta">{u.email}</span></td>
                  <td>{u.roles ?? ctx.t("Member")}</td>
                  <td>
                    <Badge tone={statusTone[u.status]}>{ctx.t(statusLabel[u.status])}</Badge>{" "}
                    {u.status === "pending" && ctx.can("users.approve") && <Action action={`/admin/users/${u.id}/approve`} label={ctx.t("Approve")} kind="primary" />}
                  </td>
                  <td><When ctx={ctx} at={u.created_at} only="date" /></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        <Pager ctx={ctx} page={n} more={more} query={`status=${encodeURIComponent(status)}&q=${encodeURIComponent(q)}&`} />
        {ctx.can("users.manage") && (
          <section>
            <h2>{ctx.t("Invite someone")}</h2>
            <form method="post" action="/admin/invites" class="stack narrow-form">
              <Field label={ctx.t("Email")} name="email" type="email" help={canEmail(ctx) ? ctx.t("We send the invitation there.") : ctx.t("Optional. You get a link to share.")} />
              {invitable.length > 0 && <Select label={ctx.t("Role")} name="role" options={[["", ctx.t("Member")], ...invitable.map((r): [string, string] => [r.id, r.name])]} />}
              <button>{ctx.t("Create invitation")}</button>
            </form>
          </section>
        )}
      </>
    ));
  });

  const showLink = (c: C, title: string, link: string, note: string) => {
    const ctx = c.var.ctx;
    return adminPage(c, { title }, (
      <>
        <Heading title={title} />
        <p>{note}</p>
        <div class="copy"><input readonly value={link} aria-label={ctx.t("Link")} /><button type="button" data-copy data-done={ctx.t("Copied")}>{ctx.t("Copy")}</button></div>
        <p><a href="/admin/users">{ctx.t("Back to people")}</a></p>
      </>
    ));
  };

  app.post("/invites", async (c) => {
    const ctx = c.var.ctx;
    must(ctx, "users.manage");
    const f = await readForm(c);
    const email = f.str("email") ? f.email() : "", role = f.str("role");
    if (!(await mayInviteAs(ctx, role))) throw new Denied("role");
    const link = await createLink(ctx, "invite", { data: { email, role }, ttl: 14 * DAY });
    await audit(ctx, "user.invite", email || role);
    const site = ctx.setting("site.name");
    const sent = email && (await sendMail(ctx, [{
      to: email, subject: ctx.t("You are invited to {site}", { site }), text: `${ctx.t("Open this link to create your account:")}\n\n${link}`,
    }]));
    return showLink(c, ctx.t("Invitation ready"), link,
      sent ? ctx.t("We sent it to {email}. You can also share this link yourself.", { email }) : ctx.t("Share this link. It works once, for 14 days."));
  });

  app.get("/users/:id{[0-9]+}", async (c) => {
    const ctx = c.var.ctx;
    mustAny(c, "users.view", "users.manage", "users.approve", "roles.assign");
    const id = Number(c.req.param("id"));
    const [users, roles] = await ctx.db.batch([
      ctx.db.prepare("SELECT * FROM users WHERE id = ? AND status != 'deleted'").bind(id),
      ctx.db.prepare(
        `SELECT r.*, EXISTS (SELECT 1 FROM user_roles ur WHERE ur.role_id = r.id AND ur.user_id = ?) AS has
         FROM roles r WHERE r.id NOT IN ('guest', 'member') ORDER BY r.name`,
      ).bind(id),
    ]);
    const user = found(users!.results[0] as User | undefined);
    const action = (path: string) => `/admin/users/${id}/${path}`;
    return adminPage(c, { title: user.name }, (
      <>
        <Heading title={user.name} sub={user.email}><Badge tone={statusTone[user.status]}>{ctx.t(statusLabel[user.status])}</Badge></Heading>
        {user.status === "pending" && ctx.can("users.approve") && <Action action={action("approve")} label={ctx.t("Approve")} kind="primary" />}
        {ctx.can("roles.assign") && (
          <form method="post" action={action("roles")} class="stack">
            <fieldset>
              <legend>{ctx.t("Roles")}</legend>
              {(roles!.results as (Role & { has: number })[]).map((r) => <Check name="role" value={r.id} label={r.name} help={r.description} checked={Boolean(r.has)} />)}
            </fieldset>
            <button>{ctx.t("Save roles")}</button>
          </form>
        )}
        {ctx.can("users.manage") && (
          <section>
            <h2>{ctx.t("Access")}</h2>
            <div class="actions">
              {user.status === "active" && <Action action={action("reset")} label={ctx.t("Create password reset link")} />}
              {user.status === "unverified" && <Action action={action("activate")} label={ctx.t("Activate")} />}
              {user.status === "suspended"
                ? <Action action={action("activate")} label={ctx.t("Lift suspension")} />
                : <Action action={action("suspend")} label={ctx.t("Suspend")} confirm={ctx.t("Suspend this account and log it out?")} />}
              <Action action={action("delete")} label={ctx.t("Delete account")} kind="danger" confirm={ctx.t("Delete this account? This cannot be undone.")} />
            </div>
          </section>
        )}
      </>
    ));
  });

  app.post("/users/:id{[0-9]+}/:action", async (c) => {
    const ctx = c.var.ctx;
    const id = Number(c.req.param("id")), action = c.req.param("action");
    const user = found(await ctx.db.prepare("SELECT * FROM users WHERE id = ? AND status != 'deleted'").bind(id).first<User>());
    must(ctx, action === "approve" ? "users.approve" : action === "roles" ? "roles.assign" : "users.manage");
    await mustOutrank(ctx, id);
    let back = `/admin/users/${id}`;

    if (action === "approve" || action === "activate") {
      const from = action === "approve" ? ["pending"] : ["suspended", "unverified"];
      if (!from.includes(user.status)) return c.redirect(back, 303);
      await ctx.db.prepare("UPDATE users SET status = 'active' WHERE id = ?").bind(id).run();
      if (user.status !== "suspended") {
        await emit(ctx, "user.activated", { userId: id });
        await notify(ctx, [id], { text: "Your account is ready. Welcome!", url: "/", email: true });
      }
      if (action === "approve") back = "/admin/users?status=pending";
    } else if (action === "suspend") {
      await mustKeepAnAdmin(ctx, id);
      await ctx.db.batch([
        ctx.db.prepare("UPDATE users SET status = 'suspended' WHERE id = ?").bind(id),
        ctx.db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
      ]);
    } else if (action === "reset") {
      if (user.status !== "active") throw new UserError("Only active accounts can get a reset link.");
      const link = await createLink(ctx, "reset", { userId: id, ttl: 2 * DAY });
      await audit(ctx, "user.reset", user.email);
      return showLink(c, ctx.t("Password reset link"), link, ctx.t("Send this link to {name}. It works once, for 2 days.", { name: user.name }));
    } else if (action === "delete") {
      await eraseUser(ctx, id);
      back = "/admin/users";
    } else if (action === "roles") {
      const wanted = new Set((await readForm(c)).all("role").filter((r) => r !== "guest" && r !== "member"));
      const { results } = await ctx.db.prepare("SELECT role_id FROM user_roles WHERE user_id = ?").bind(id).all<{ role_id: string }>();
      const current = new Set(results.map((r) => r.role_id));
      for (const role of wanted) {
        if (!current.has(role) && !covers(ctx, await rolePermissions(ctx, role))) throw new Denied("role");
      }
      if (current.has("admin") && !wanted.has("admin")) await mustKeepAnAdmin(ctx, id);
      await ctx.db.batch([
        ctx.db.prepare("DELETE FROM user_roles WHERE user_id = ?").bind(id),
        ctx.db.prepare("INSERT INTO user_roles SELECT ?, id FROM roles WHERE id IN (SELECT value FROM json_each(?))").bind(id, JSON.stringify([...wanted])),
      ]);
    } else return c.notFound();

    await audit(ctx, `user.${action}`, user.email);
    flash(c, ctx.t("Saved."));
    return c.redirect(back, 303);
  });

  // ----- Roles -----

  app.get("/roles", async (c) => {
    const ctx = c.var.ctx;
    must(ctx, "roles.manage");
    const { results } = await ctx.db.prepare(
      `SELECT r.*, (SELECT COUNT(*) FROM user_roles ur WHERE ur.role_id = r.id) AS people FROM roles r ORDER BY r.system DESC, r.name`,
    ).all<Role & { people: number }>();
    return adminPage(c, { title: ctx.t("Roles") }, (
      <>
        <Heading title={ctx.t("Roles")} sub={ctx.t("Every active account is a member. Other roles add to what members can do.")} />
        <ul class="list">
          {results.map((r) => (
            <li>
              <div><a href={`/admin/roles/${r.id}`}>{ctx.t(r.name)}</a><br /><span class="meta">{ctx.t(r.description)}</span></div>
              {!["guest", "member"].includes(r.id) && <span class="meta">{ctx.tn("{n} person", "{n} people", r.people)}</span>}
            </li>
          ))}
        </ul>
        <section>
          <h2>{ctx.t("New role")}</h2>
          <form method="post" class="stack narrow-form">
            <Field label={ctx.t("Name")} name="name" required maxlength={60} />
            <Field label={ctx.t("Description")} name="description" />
            <button>{ctx.t("Create role")}</button>
          </form>
        </section>
      </>
    ));
  });

  app.post("/roles", async (c) => {
    const ctx = c.var.ctx;
    must(ctx, "roles.manage");
    const f = await readForm(c);
    const name = f.str("name", { required: true, max: 60 });
    const id = slugify(name);
    const row = await ctx.db.prepare("INSERT INTO roles (id, name, description) VALUES (?, ?, ?) ON CONFLICT DO NOTHING RETURNING id")
      .bind(id, name, f.str("description")).first();
    if (!row) throw new UserError("There is already a role with this name.");
    await audit(ctx, "role.create", name);
    return c.redirect(`/admin/roles/${id}`, 303);
  });

  app.get("/roles/:id", async (c) => {
    const ctx = c.var.ctx;
    must(ctx, "roles.manage");
    const role = found(await ctx.db.prepare("SELECT * FROM roles WHERE id = ?").bind(c.req.param("id")).first<Role>());
    const granted = await rolePermissions(ctx, role.id);
    return adminPage(c, { title: ctx.t(role.name) }, (
      <>
        <Heading title={ctx.t(role.name)} sub={ctx.t(role.description)}>
          {!role.system && covers(ctx, granted) && (
            <Action action={`/admin/roles/${role.id}/delete`} label={ctx.t("Delete role")} kind="danger" confirm={ctx.t("Delete this role? People who have it lose its permissions.")} />
          )}
        </Heading>
        {!role.system && <p>{ctx.t("People with this role can also do everything that members can.")}</p>}
        {role.id === "admin" ? <p>{ctx.t("Administrators can do everything. This cannot be changed.")}</p> : (
          <form method="post" class="stack">
            <PermissionPicker ctx={ctx} selected={new Set(granted)} plugins={ctx.plugins} />
            <button>{ctx.t("Save permissions")}</button>
          </form>
        )}
      </>
    ));
  });

  app.post("/roles/:id", async (c) => {
    const ctx = c.var.ctx;
    must(ctx, "roles.manage");
    const role = found(await ctx.db.prepare("SELECT * FROM roles WHERE id = ? AND id != 'admin'").bind(c.req.param("id")).first<Role>());
    const wanted = new Set((await readForm(c)).all("permission"));
    // Only touches what this person could see and tick: permissions they hold, from plugins that are on.
    const editable = allPermissions.map((p) => p.key).filter((k) => ctx.can(k) && isListed(k, ctx.plugins.map((p) => p.id)));
    await ctx.db.batch([
      ctx.db.prepare("DELETE FROM role_permissions WHERE role_id = ? AND permission IN (SELECT value FROM json_each(?))").bind(role.id, JSON.stringify(editable)),
      ctx.db.prepare("INSERT INTO role_permissions SELECT ?, value FROM json_each(?)").bind(role.id, JSON.stringify(editable.filter((k) => wanted.has(k)))),
    ]);
    await audit(ctx, "role.permissions", role.name);
    flash(c, ctx.t("Saved."));
    return c.redirect(`/admin/roles/${role.id}`, 303);
  });

  app.post("/roles/:id/delete", async (c) => {
    const ctx = c.var.ctx;
    must(ctx, "roles.manage");
    const role = found(await ctx.db.prepare("SELECT * FROM roles WHERE id = ? AND system = 0").bind(c.req.param("id")).first<Role>());
    if (!covers(ctx, await rolePermissions(ctx, role.id))) throw new Denied("role");
    await ctx.db.prepare("DELETE FROM roles WHERE id = ?").bind(role.id).run();
    await audit(ctx, "role.delete", role.name);
    return c.redirect("/admin/roles", 303);
  });

  // ----- Plugins and settings -----

  app.get("/plugins", (c) => {
    const ctx = c.var.ctx;
    must(ctx, "settings.manage");
    return adminPage(c, { title: ctx.t("Plugins") }, (
      <>
        <Heading title={ctx.t("Plugins")} sub={ctx.t("Turning a plugin off hides it. Its content is kept.")} />
        <ul class="list">
          {allPlugins.map((p) => {
            const on = ctx.setting<boolean>(`${p.id}.enabled`);
            return (
              <li>
                <div>
                  <strong>{ctx.t(p.name)}</strong> {on && <Badge tone="good">{ctx.t("On")}</Badge>}<br />
                  <span class="meta">{ctx.t(p.description)}</span>
                </div>
                <div class="actions">
                  {on && p.settings?.length && <a class="button secondary" href={`/admin/plugins/${p.id}`}>{ctx.t("Settings")}</a>}
                  <Action action={`/admin/plugins/${p.id}/toggle`} name="on" value={on ? "0" : "1"} label={on ? ctx.t("Turn off") : ctx.t("Turn on")} />
                </div>
              </li>
            );
          })}
        </ul>
      </>
    ));
  });

  app.post("/plugins/:id/toggle", async (c) => {
    const ctx = c.var.ctx;
    must(ctx, "settings.manage");
    const plugin = found(allPlugins.find((p) => p.id === c.req.param("id")));
    const on = (await readForm(c)).bool("on");
    await saveSettings(ctx, { [`${plugin.id}.enabled`]: on });
    await audit(ctx, on ? "plugin.on" : "plugin.off", plugin.name);
    return c.redirect("/admin/plugins", 303);
  });

  app.get("/plugins/:id", (c) => {
    const ctx = c.var.ctx;
    must(ctx, "settings.manage");
    const plugin = found(ctx.plugins.find((p) => p.id === c.req.param("id") && p.settings?.length));
    return adminPage(c, { title: ctx.t(plugin.name) }, (
      <>
        <Heading title={ctx.t(plugin.name)} sub={ctx.t(plugin.description)} />
        <form method="post" class="stack narrow-form"><SettingFields ctx={ctx} defs={plugin.settings!} prefix={`${plugin.id}.`} /><button>{ctx.t("Save")}</button></form>
      </>
    ));
  });

  app.post("/plugins/:id", async (c) => {
    const ctx = c.var.ctx;
    must(ctx, "settings.manage");
    const plugin = found(ctx.plugins.find((p) => p.id === c.req.param("id") && p.settings?.length));
    await saveSettings(ctx, readSettings(await readForm(c), plugin.settings!, `${plugin.id}.`));
    await audit(ctx, "settings.save", plugin.name);
    flash(c, ctx.t("Saved."));
    return c.redirect(`/admin/plugins/${plugin.id}`, 303);
  });

  app.get("/settings", (c) => {
    const ctx = c.var.ctx;
    must(ctx, "settings.manage");
    return adminPage(c, { title: ctx.t("Settings") }, (
      <>
        <Heading title={ctx.t("Settings")} />
        <form method="post" class="stack narrow-form"><SettingFields ctx={ctx} defs={coreSettings} /><button>{ctx.t("Save")}</button></form>
        {!canEmail(ctx) && <p class="help">{ctx.t("Email is not set up. Invitations and password resets give you a link to share instead.")}</p>}
      </>
    ));
  });

  app.post("/settings", async (c) => {
    const ctx = c.var.ctx;
    must(ctx, "settings.manage");
    const values = readSettings(await readForm(c), coreSettings);
    if (!validTimeZone(String(values["site.tz"]))) throw new UserError("This time zone does not exist. Use a name such as America/Sao_Paulo.");
    if (!/^https?:\/\/[^/\s]+$/.test(String(values["site.url"]).replace(/\/+$/, ""))) throw new UserError("Enter a full web address, starting with https://");
    await saveSettings(ctx, values);
    await audit(ctx, "settings.save");
    flash(c, ctx.t("Saved."));
    return c.redirect("/admin/settings", 303);
  });

  // ----- Files and activity -----

  app.get("/files", async (c) => {
    const ctx = c.var.ctx;
    must(ctx, "files.manage");
    const n = pageNumber(c);
    const { results } = await ctx.db.prepare("SELECT * FROM files ORDER BY created_at DESC LIMIT ? OFFSET ?")
      .bind(PAGE_SIZE + 1, (n - 1) * PAGE_SIZE).all<FileRow>();
    const { rows, more } = paged(results);
    return adminPage(c, { title: ctx.t("Files") }, (
      <>
        <Heading title={ctx.t("Files")} />
        {ctx.can("files.upload") && <div class="uploader" data-uploader data-error={ctx.t("Upload failed")}><input type="file" aria-label={ctx.t("Upload a file")} /></div>}
        {!rows.length && <Empty>{ctx.t("Nothing uploaded yet.")}</Empty>}
        <ul class="list">
          {rows.map((f) => (
            <li>
              <div class="file">
                {f.mime.startsWith("image/") && <img src={fileUrl(f)} alt="" loading="lazy" />}
                <div><a href={fileUrl(f)}>{f.name}</a><br /><span class="meta">{fileUrl(f)} · {Math.ceil(f.size / 1024)} KB · <When ctx={ctx} at={f.created_at} only="date" /></span></div>
              </div>
              <Action action={`/admin/files/${f.id}/delete`} label={ctx.t("Delete")} kind="link" confirm={ctx.t("Delete this file? Pages that use it will show a gap.")} />
            </li>
          ))}
        </ul>
        <Pager ctx={ctx} page={n} more={more} />
      </>
    ));
  });

  app.post("/files/:id/delete", async (c) => {
    const ctx = c.var.ctx;
    must(ctx, "files.manage");
    await deleteFile(ctx, c.req.param("id"));
    await audit(ctx, "file.delete", c.req.param("id"));
    return c.redirect("/admin/files", 303);
  });

  app.get("/audit", async (c) => {
    const ctx = c.var.ctx;
    must(ctx, "audit.view");
    const n = pageNumber(c);
    const { results } = await ctx.db.prepare(
      "SELECT a.*, u.name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT ? OFFSET ?",
    ).bind(PAGE_SIZE + 1, (n - 1) * PAGE_SIZE).all<{ name: string | null; action: string; target: string; created_at: number }>();
    const { rows, more } = paged(results);
    return adminPage(c, { title: ctx.t("Activity") }, (
      <>
        <Heading title={ctx.t("Activity")} sub={ctx.t("The last 12 months of administrative actions.")} />
        <div class="table"><table>
          <thead><tr><th>{ctx.t("When")}</th><th>{ctx.t("Who")}</th><th>{ctx.t("Action")}</th><th>{ctx.t("Item")}</th></tr></thead>
          <tbody>{rows.map((a) => <tr><td><When ctx={ctx} at={a.created_at} /></td><td><Person ctx={ctx} name={a.name} /></td><td><code>{a.action}</code></td><td>{a.target}</td></tr>)}</tbody>
        </table></div>
        <Pager ctx={ctx} page={n} more={more} />
      </>
    ));
  });

  root.route("/admin", app);
}

/** Whether the permission belongs to the core or to one of the given plugins. */
const isListed = (key: string, pluginIds: string[]) => {
  const owner = allPlugins.find((p) => p.permissions?.some((x) => x.key === key));
  return !owner || pluginIds.includes(owner.id);
};
