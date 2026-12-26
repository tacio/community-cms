import { html, raw } from "hono/html";
import type { Child, PropsWithChildren } from "hono/jsx";
import { markdown } from "./markdown.ts";
import { corePermissions } from "./registry.ts";
import * as time from "./time.ts";
import type { C, Ctx, NavItem, SettingDef } from "./types.ts";
import { PAGE_SIZE } from "./util.ts";

type WithCtx<P = {}> = PropsWithChildren<P & { ctx: Ctx }>;

// ---------- Page shell ----------

export async function siteNav(ctx: Ctx): Promise<NavItem[]> {
  const items = await Promise.all(ctx.plugins.map(async (p) => (typeof p.nav === "function" ? p.nav(ctx) : (p.nav ?? []))));
  return items.flat().filter((i) => !i.permission || ctx.can(i.permission));
}

export function adminNav(ctx: Ctx): NavItem[] {
  const core: NavItem[] = [
    { href: "/admin/users", label: "People", permission: "users.view" },
    { href: "/admin/users", label: "People", permission: "users.manage" },
    { href: "/admin/roles", label: "Roles", permission: "roles.manage" },
    { href: "/admin/files", label: "Files", permission: "files.manage" },
    { href: "/admin/plugins", label: "Plugins", permission: "settings.manage" },
    { href: "/admin/settings", label: "Settings", permission: "settings.manage" },
    { href: "/admin/audit", label: "Activity", permission: "audit.view" },
  ];
  const seen = new Set<string>();
  return [...core, ...ctx.plugins.flatMap((p) => p.adminNav ?? [])]
    .filter((i) => (!i.permission || ctx.can(i.permission)) && !seen.has(i.href) && seen.add(i.href));
}

const active = (ctx: Ctx, href: string) => (ctx.path === href || ctx.path.startsWith(href + "/") ? "page" : undefined);

const Shell = async ({ ctx, title, bare, children }: WithCtx<{ title?: string; bare?: boolean }>) => {
  const name = ctx.setting("site.name");
  const locked = ctx.setting<boolean>("site.private") && !ctx.user;
  const nav = bare || locked ? [] : await siteNav(ctx);
  const logo = ctx.setting("site.logo");
  return (
    <html lang={ctx.locale}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title ? `${title} · ${name}` : name}</title>
        {ctx.setting("site.tagline") && <meta name="description" content={ctx.setting("site.tagline")} />}
        <link rel="icon" href={logo || "/icon.svg"} />
        <link rel="stylesheet" href="/style.css" />
        <link rel="stylesheet" href={`/theme.css?c=${encodeURIComponent(ctx.setting("site.color"))}`} />
        <script src="/app.js" defer></script>
      </head>
      <body>
        <a class="skip" href="#content">{ctx.t("Skip to content")}</a>
        <header class="site-header">
          <div class="wrap">
            <a class="brand" href="/">{logo && <img src={logo} alt="" />}<span>{name}</span></a>
            {!bare && (
              <>
                {nav.length > 0 && (
                  <button class="menu-button" type="button" aria-expanded="false" aria-controls="site-nav">{ctx.t("Menu")}</button>
                )}
                <nav id="site-nav" class="site-nav" aria-label={ctx.t("Main")}>
                  {nav.map((i) => <a href={i.href} aria-current={active(ctx, i.href)}>{ctx.t(i.label)}</a>)}
                </nav>
                <div class="account">
                  {!locked && <a href="/search" aria-label={ctx.t("Search")}><Icon name="search" /></a>}
                  {ctx.user ? (
                    <>
                      <a href="/notifications" class="bell" aria-label={ctx.tn("{n} unread notification", "{n} unread notifications", ctx.unread)}>
                        <Icon name="bell" />{ctx.unread > 0 && <span class="count">{ctx.unread > 99 ? "99+" : ctx.unread}</span>}
                      </a>
                      {adminNav(ctx).length > 0 && <a href="/admin">{ctx.t("Admin")}</a>}
                      <a href="/account">{ctx.t("Account")}</a>
                    </>
                  ) : (
                    <>
                      <a href="/login">{ctx.t("Log in")}</a>
                      {ctx.setting("site.registration") !== "closed" && <a class="button small" href="/register">{ctx.t("Join")}</a>}
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        </header>
        <main id="content" class="wrap">{children}</main>
        {!bare && (
          <footer class="site-footer"><div class="wrap">
            <span>{ctx.setting("site.footer") || name}</span>
          </div></footer>
        )}
      </body>
    </html>
  );
};

interface PageOptions { title?: string; status?: 200 | 403 | 404 | 422 | 429 | 500; bare?: boolean }

/** Renders a public page. */
export function page(c: C, options: PageOptions, body: Child) {
  const ctx = c.var.ctx;
  return c.html(html`<!doctype html>${(<Shell ctx={ctx} title={options.title} bare={options.bare}><Flash c={c} />{body}</Shell>)}`, options.status ?? 200);
}

/** Renders a page inside the admin area. */
export function adminPage(c: C, options: PageOptions, body: Child) {
  const ctx = c.var.ctx;
  return page(c, options, (
    <div class="admin">
      <nav class="admin-nav" aria-label={ctx.t("Admin")}>
        <a href="/admin" aria-current={ctx.path === "/admin" ? "page" : undefined}>{ctx.t("Overview")}</a>
        {adminNav(ctx).map((i) => <a href={i.href} aria-current={active(ctx, i.href)}>{ctx.t(i.label)}</a>)}
      </nav>
      <div class="admin-body">{body}</div>
    </div>
  ));
}

// ---------- One-time messages ----------

/** Shows a message on the next page. Pass text that is already translated. */
export function flash(c: C, message: string): void {
  c.header("set-cookie", `flash=${encodeURIComponent(message.slice(0, 600))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=60`, { append: true });
}

const Flash = ({ c }: { c: C }) => {
  const match = /(?:^|;\s*)flash=([^;]+)/.exec(c.req.header("cookie") ?? "");
  if (!match) return null;
  c.header("set-cookie", "flash=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0", { append: true });
  let text = "";
  try { text = decodeURIComponent(match[1]!); } catch { return null; }
  return <p class="flash" role="status">{text}</p>;
};

// ---------- Building blocks ----------

const icons = {
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm5 12 5 5",
  bell: "M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7Zm4 11h4",
};
export const Icon = ({ name }: { name: keyof typeof icons }) => (
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={icons[name]} /></svg>
);

export const Heading = ({ title, children, sub }: PropsWithChildren<{ title: string; sub?: Child }>) => (
  <div class="heading">
    <div><h1>{title}</h1>{sub && <p class="sub">{sub}</p>}</div>
    {children && <div class="actions">{children}</div>}
  </div>
);

export const Prose = ({ text }: { text: string }) => <div class="prose">{raw(markdown(text))}</div>;

export const Empty = ({ children }: PropsWithChildren) => <div class="empty">{children}</div>;

export const Badge = ({ children, tone }: PropsWithChildren<{ tone?: "good" | "warn" | "bad" }>) => (
  <span class={`badge ${tone ?? ""}`}>{children}</span>
);

export const When = ({ ctx, at, only }: { ctx: Ctx; at: number; only?: "date" }) => (
  <time datetime={new Date(at).toISOString()}>{only ? time.date(ctx, at) : time.dateTime(ctx, at)}</time>
);

export const Person = ({ ctx, name }: { ctx: Ctx; name: string | null }) => <span class="person">{name || ctx.t("Former member")}</span>;

/** Address of an image, with a button to upload one. */
export const ImageField = ({ ctx, label, name, value }: { ctx: Ctx; label: string; name: string; value?: string | null }) => (
  <div class="field" data-image-field data-error={ctx.t("Upload failed")}>
    <label class="label" for={`f-${name}`}>{label}</label>
    {ctx.can("files.upload") && <input type="file" accept="image/*" aria-label={label} />}
    <input id={`f-${name}`} name={name} value={value ?? ""} maxlength={400} placeholder="/files/…" />
    <span class="help">{ctx.t("Address of an uploaded image, such as /files/…")}</span>
  </div>
);

interface FieldProps {
  label: string; name: string; help?: string; value?: string | number | null; type?: string; required?: boolean;
  maxlength?: number; min?: number | string; max?: number | string; placeholder?: string; autocomplete?: string; accept?: string;
}

export const Field = ({ label, help, value, type = "text", ...rest }: FieldProps) => (
  <label class="field">
    <span class="label">{label}</span>
    <input type={type} value={value ?? undefined} maxlength={type === "text" ? 200 : undefined} {...rest} />
    {help && <span class="help">{help}</span>}
  </label>
);

export const TextArea = ({ label, help, value, rows = 4, ...rest }: Omit<FieldProps, "type"> & { rows?: number }) => (
  <label class="field">
    <span class="label">{label}</span>
    <textarea rows={rows} maxlength={2000} {...rest}>{value ?? ""}</textarea>
    {help && <span class="help">{help}</span>}
  </label>
);

/** Text area with formatting buttons, upload and preview. Works as a plain one without JavaScript. */
export const Editor = ({ ctx, label, name, value, required, rows = 10 }:
  { ctx: Ctx; label: string; name: string; value?: string | null; required?: boolean; rows?: number }) => (
  <div class="field editor" data-editor data-upload={ctx.can("files.upload") ? "1" : undefined}
    data-words={JSON.stringify(Object.fromEntries(["Bold", "Italic", "Heading", "List", "Quote", "Link", "Image", "Preview", "Write", "Uploading…", "Upload failed"].map((w) => [w, ctx.t(w)])))}>
    <label class="label" for={`f-${name}`}>{label}</label>
    <textarea id={`f-${name}`} name={name} rows={rows} required={required} maxlength={50000}>{value ?? ""}</textarea>
    <span class="help">{ctx.t("You can format text with Markdown.")}</span>
  </div>
);

export const Select = ({ label, name, value, options, help }:
  { label: string; name: string; value?: string | number | null; options: [string | number, string][]; help?: string }) => (
  <label class="field">
    <span class="label">{label}</span>
    <select name={name}>{options.map(([v, text]) => <option value={String(v)} selected={String(v) === String(value ?? "")}>{text}</option>)}</select>
    {help && <span class="help">{help}</span>}
  </label>
);

export const Check = ({ label, name, checked, value = "1", help, disabled }:
  { label: string; name: string; checked?: boolean; value?: string; help?: string; disabled?: boolean }) => (
  <label class="check">
    <input type="checkbox" name={name} value={value} checked={checked} disabled={disabled} />
    <span>{label}{help && <span class="help">{help}</span>}</span>
  </label>
);

/** A single button that submits a form. `confirm` asks first. */
export const Action = ({ action, label, name, value, confirm, kind = "secondary" }:
  { action: string; label: string; name?: string; value?: string | number; confirm?: string; kind?: "secondary" | "danger" | "primary" | "link" }) => (
  <form method="post" action={action} class="inline" data-confirm={confirm}>
    {name && <input type="hidden" name={name} value={value ?? "1"} />}
    <button class={kind === "primary" ? "" : kind}>{label}</button>
  </form>
);

/** Previous/next links. Query one row more than PAGE_SIZE to know if there is a next page. */
export const Pager = ({ ctx, page, more, query = "" }: { ctx: Ctx; page: number; more: boolean; query?: string }) =>
  page === 1 && !more ? null : (
    <nav class="pager" aria-label={ctx.t("Pages")}>
      {page > 1 ? <a href={`?${query}page=${page - 1}`} rel="prev">{ctx.t("Previous")}</a> : <span />}
      {more && <a href={`?${query}page=${page + 1}`} rel="next">{ctx.t("Next")}</a>}
    </nav>
  );

export function paged<T>(rows: T[]): { rows: T[]; more: boolean } {
  return { rows: rows.slice(0, PAGE_SIZE), more: rows.length > PAGE_SIZE };
}

export const SettingFields = ({ ctx, defs, prefix = "" }: { ctx: Ctx; defs: SettingDef[]; prefix?: string }) => (
  <>
    {defs.map((d) => {
      const name = prefix + d.key;
      const value = ctx.setting<string | number | boolean>(name);
      const common = { label: ctx.t(d.label), name, help: d.help && ctx.t(d.help) };
      if (d.type === "bool") return <Check {...common} checked={Boolean(value)} />;
      if (d.type === "markdown") return <Editor ctx={ctx} label={common.label} name={name} value={String(value)} />;
      if (d.type === "image") return <ImageField ctx={ctx} label={common.label} name={name} value={String(value)} />;
      if (d.type === "select") return <Select {...common} value={String(value)} options={d.options!.map(([v, l]) => [v, ctx.t(l)])} />;
      return <Field {...common} type={d.type} value={String(value)} required={d.required} min={d.type === "number" ? 0 : undefined} />;
    })}
  </>
);

/** Checkboxes for every permission, grouped by the plugin that declares them. */
export const PermissionPicker = ({ ctx, selected, plugins }: { ctx: Ctx; selected: Set<string>; plugins: Ctx["plugins"] }) => (
  <>
    {[{ id: "core", name: "Site", permissions: corePermissions }, ...plugins.filter((p) => p.permissions?.length)].map((group) => (
      <fieldset>
        <legend>{ctx.t(group.name)}</legend>
        {group.permissions!.map((p) => (
          <Check name="permission" value={p.key} label={ctx.t(p.label)} checked={selected.has(p.key)} disabled={!ctx.can(p.key)} />
        ))}
      </fieldset>
    ))}
  </>
);
