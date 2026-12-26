import {
  Action, Badge, Empty, Field, Heading, Select, UserError, When, audit, definePlugin, deleteFile, found, must, page, readForm, safeUrl,
} from "../plugin-api.ts";

interface Item { id: number; title: string; description: string; folder: string; url: string; file_id: string | null; members_only: number; created_at: number }

export default definePlugin({
  id: "library",
  name: "Library",
  description: "Documents and links in folders, such as minutes, statutes and forms.",
  permissions: [{ key: "library.manage", label: "Add and remove documents", roles: ["editor"] }],
  migrations: [{
    id: "001",
    sql: [`CREATE TABLE library_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL, folder TEXT NOT NULL,
      url TEXT NOT NULL, file_id TEXT, members_only INTEGER NOT NULL, created_at INTEGER NOT NULL
    )`],
  }],
  nav: [{ href: "/library", label: "Library" }],

  routes(app) {
    app.get("/", async (c) => {
      const ctx = c.var.ctx, manager = ctx.can("library.manage");
      const { results } = await ctx.db.prepare("SELECT * FROM library_items WHERE members_only <= ? ORDER BY folder COLLATE NOCASE, created_at DESC LIMIT 1000").bind(ctx.user ? 1 : 0).all<Item>();
      const folders = Map.groupBy(results, (i) => i.folder);
      return page(c, { title: ctx.t("Library") }, (
        <div class="narrow">
          <Heading title={ctx.t("Library")}>{manager && <a class="button" href="/library/new">{ctx.t("Add document")}</a>}</Heading>
          {!results.length && <Empty>{ctx.t("No documents yet.")}</Empty>}
          {[...folders].map(([folder, items]) => (
            <section>
              <h2>{folder || ctx.t("General")}</h2>
              <ul class="list">{items.map((i) => (
                <li>
                  <div><a href={i.url} rel="noopener">{i.title}</a> {i.members_only ? <Badge>{ctx.t("Members")}</Badge> : null}<br /><span class="meta">{i.description && `${i.description} · `}<When ctx={ctx} at={i.created_at} only="date" /></span></div>
                  {manager && <Action action={`/library/${i.id}/delete`} label={ctx.t("Delete")} kind="link" confirm={ctx.t("Delete this document?")} />}
                </li>
              ))}</ul>
            </section>
          ))}
        </div>
      ));
    });

    app.get("/new", async (c) => {
      const ctx = c.var.ctx;
      must(ctx, "library.manage");
      const { results } = await ctx.db.prepare("SELECT DISTINCT folder FROM library_items WHERE folder != '' ORDER BY folder").all<{ folder: string }>();
      return page(c, { title: ctx.t("Add document") }, (
        <div class="narrow">
          <Heading title={ctx.t("Add document")} />
          <form method="post" class="stack">
            <Field label={ctx.t("Title")} name="title" required />
            <Field label={ctx.t("Description")} name="description" />
            <label class="field"><span class="label">{ctx.t("Folder")}</span><input name="folder" list="folders" maxlength={80} /><datalist id="folders">{results.map((r) => <option value={r.folder} />)}</datalist></label>
            <Select label={ctx.t("Who can see it")} name="members_only" options={[[0, ctx.t("Everyone")], [1, ctx.t("Members")]]} />
            {ctx.can("files.upload") && (
              <label class="field" data-file-field data-error={ctx.t("Upload failed")}><span class="label">{ctx.t("File")}</span><input type="file" /><input type="hidden" name="file" /></label>
            )}
            <Field label={ctx.t("Or a link")} name="url" type="url" placeholder="https://" help={ctx.t("Good for large files kept in Google Drive or similar.")} />
            <button>{ctx.t("Add document")}</button>
          </form>
        </div>
      ));
    });

    app.post("/new", async (c) => {
      const ctx = c.var.ctx;
      must(ctx, "library.manage");
      const f = await readForm(c);
      const membersOnly = Number(f.bool("members_only")), title = f.str("title", { required: true });
      let url = f.str("url", { max: 1000 }), fileId: string | null = null;
      const uploaded = /^\/files\/([0-9a-f]{24})\/\S+$/.exec(f.str("file", { max: 600 }));
      if (uploaded) {
        // Only files this person just uploaded, so nobody can attach (and later delete) someone else's.
        const row = await ctx.db.prepare("UPDATE files SET members_only = ? WHERE id = ? AND user_id = ? RETURNING id").bind(membersOnly, uploaded[1], ctx.user!.id).first<{ id: string }>();
        fileId = found(row).id;
        url = uploaded[0];
      } else if (url) url = safeUrl(url);
      else throw new UserError("Choose a file or enter a link.");
      await ctx.db.prepare("INSERT INTO library_items (title, description, folder, url, file_id, members_only, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(title, f.str("description"), f.str("folder", { max: 80 }), url, fileId, membersOnly, Date.now()).run();
      await audit(ctx, "library.add", title);
      return c.redirect("/library", 303);
    });

    app.post("/:id{[0-9]+}/delete", async (c) => {
      const ctx = c.var.ctx;
      must(ctx, "library.manage");
      const item = found(await ctx.db.prepare("DELETE FROM library_items WHERE id = ? RETURNING *").bind(c.req.param("id")).first<Item>());
      if (item.file_id) await deleteFile(ctx, item.file_id);
      await audit(ctx, "library.delete", item.title);
      return c.redirect("/library", 303);
    });
  },

  async search(ctx, q) {
    const { results } = await ctx.db.prepare("SELECT * FROM library_items WHERE members_only <= ?1 AND (instr(lower(title), lower(?2)) OR instr(lower(description), lower(?2))) LIMIT 10").bind(ctx.user ? 1 : 0, q).all<Item>();
    return results.map((i) => ({ title: i.title, url: i.url, kind: "Document", excerpt: i.description }));
  },
  locales: {
    "pt-BR": {
      "Library": "Biblioteca", "Document": "Documento", "Documents and links in folders, such as minutes, statutes and forms.": "Documentos e links em pastas, como atas, estatutos e formulários.",
      "Add and remove documents": "Adicionar e remover documentos", "Add document": "Adicionar documento", "No documents yet.": "Nenhum documento ainda.", "General": "Geral", "Delete this document?": "Excluir este documento?",
      "Folder": "Pasta", "File": "Arquivo", "Or a link": "Ou um link", "Good for large files kept in Google Drive or similar.": "Bom para arquivos grandes guardados no Google Drive ou similar.", "Choose a file or enter a link.": "Escolha um arquivo ou informe um link.",
    },
  },
});
