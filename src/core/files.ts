import type { App, Ctx } from "./types.ts";
import { Denied, UserError, audit, found, must, mustLogin, randomToken } from "./util.ts";

const CHUNK = 900_000; // Base64 of this fits D1's 2 MB row limit.
const MAX_IN_DATABASE = 3_000_000;
const MAX_IN_R2 = 25_000_000;

/** Only these are shown in the browser. Everything else is downloaded. */
const INLINE = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"]);

export const maxUpload = (ctx: Ctx) => (ctx.env.MEDIA ? MAX_IN_R2 : MAX_IN_DATABASE);

export interface FileRow {
  id: string; name: string; mime: string; size: number; storage: "d1" | "r2"; members_only: number; user_id: number | null; created_at: number;
}

export const fileUrl = (f: Pick<FileRow, "id" | "name">) => `/files/${f.id}/${encodeURIComponent(f.name)}`;

export async function saveFile(ctx: Ctx, file: { name: string; mime: string; data: ArrayBuffer; membersOnly?: boolean }): Promise<FileRow> {
  const size = file.data.byteLength;
  if (!size) throw new UserError("Choose a file first.");
  if (size > maxUpload(ctx)) throw new UserError("This file is too large.");
  const row: FileRow = {
    id: randomToken(12),
    name: file.name.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(-120) || "file",
    mime: /^[\w.+-]+\/[\w.+-]+$/.test(file.mime) ? file.mime.toLowerCase() : "application/octet-stream",
    size, storage: ctx.env.MEDIA ? "r2" : "d1", members_only: file.membersOnly ? 1 : 0, user_id: ctx.user?.id ?? null, created_at: Date.now(),
  };
  const insert = ctx.db.prepare("INSERT INTO files (id, name, mime, size, storage, members_only, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(row.id, row.name, row.mime, row.size, row.storage, row.members_only, row.user_id, row.created_at);
  if (ctx.env.MEDIA) {
    await ctx.env.MEDIA.put(row.id, file.data);
    await insert.run();
  } else {
    const chunks = [];
    for (let i = 0; i * CHUNK < size; i++) {
      const data = Buffer.from(file.data, i * CHUNK, Math.min(CHUNK, size - i * CHUNK)).toString("base64");
      chunks.push(ctx.db.prepare("INSERT INTO file_chunks VALUES (?, ?, ?)").bind(row.id, i, data));
    }
    await ctx.db.batch([insert, ...chunks]);
  }
  return row;
}

export async function deleteFile(ctx: Ctx, id: string): Promise<void> {
  const file = await ctx.db.prepare("SELECT * FROM files WHERE id = ?").bind(id).first<FileRow>();
  if (!file) return;
  if (file.storage === "r2") await ctx.env.MEDIA?.delete(id);
  await ctx.db.prepare("DELETE FROM files WHERE id = ?").bind(id).run();
}

export function fileRoutes(app: App): void {
  // The browser sends the file as the raw body, which costs far less CPU than a multipart form.
  app.post("/files", async (c) => {
    const ctx = c.var.ctx;
    mustLogin(ctx);
    must(ctx, "files.upload");
    if (Number(c.req.header("content-length") ?? 0) > maxUpload(ctx)) throw new UserError("This file is too large.");
    let name = "file";
    try { name = decodeURIComponent(c.req.header("x-file-name") ?? "file"); } catch { /* keep the default */ }
    const file = await saveFile(ctx, {
      name, mime: c.req.header("content-type") ?? "", data: await c.req.arrayBuffer(), membersOnly: c.req.header("x-members-only") === "1",
    });
    await audit(ctx, "file.upload", file.name);
    return c.json({ id: file.id, name: file.name, url: fileUrl(file) });
  });

  app.get("/files/:id/:name", async (c) => {
    const ctx = c.var.ctx;
    const file = found(await ctx.db.prepare("SELECT * FROM files WHERE id = ?").bind(c.req.param("id")).first<FileRow>());
    if (file.members_only && !ctx.user) throw new Denied("login");
    const secret = file.members_only || ctx.setting<boolean>("site.private");
    const headers = {
      "content-type": INLINE.has(file.mime) ? file.mime : "application/octet-stream",
      "content-disposition": `${INLINE.has(file.mime) ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name).replaceAll("'", "%27")}`,
      "cache-control": secret ? "private, max-age=3600" : "public, max-age=31536000, immutable",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "x-content-type-options": "nosniff",
    };
    if (file.storage === "r2") return new Response(found(await ctx.env.MEDIA?.get(file.id)).body, { headers });
    const { results } = await ctx.db.prepare("SELECT data FROM file_chunks WHERE file_id = ? ORDER BY idx").bind(file.id).all<{ data: string }>();
    return new Response(Buffer.concat(results.map((r) => Buffer.from(r.data, "base64"))), { headers });
  });
}
