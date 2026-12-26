// The platform side of the site. The site itself is written in Blood (see src/) and compiled to
// build/cms.wasm; this file gives it what WebAssembly cannot reach: the request, the database,
// stored files, email, random numbers, digests and time zones. src/core/host.blood is the other side.
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import site from "../build/cms.wasm";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const CHUNK = 900_000; // Base64 of this fits D1's 2 MB row limit.
const MAX_FORM = 2_000_000;

// ---------- Dates ----------

const STYLES = {
  date: { dateStyle: "medium" },
  dateTime: { dateStyle: "medium", timeStyle: "short" },
  long: { weekday: "long", day: "numeric", month: "long", year: "numeric" },
  time: { timeStyle: "short" },
  month: { month: "short" },
  day: { day: "numeric" },
  local: { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
};
// Creating a formatter is slow compared with using one, so they are kept.
const formatters = new Map();

function formatDate({ style, locale, tz, ms }) {
  const key = `${style}|${locale}|${tz}`;
  try {
    if (!formatters.has(key)) {
      if (formatters.size > 200) formatters.clear();
      formatters.set(key, new Intl.DateTimeFormat(locale, { ...STYLES[style], timeZone: tz }));
    }
    const format = formatters.get(key);
    if (style === "local") {
      const p = Object.fromEntries(format.formatToParts(ms).map((x) => [x.type, x.value]));
      return `${p.year.padStart(4, "0")}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
    }
    return style === "month" ? format.format(ms).replace(".", "") : format.format(ms);
  } catch {
    return ""; // An unknown time zone.
  }
}

// ---------- Work that is ready at once ----------

const quick = {
  random: ({ bytes }) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("hex"),
  sha256: ({ text }) => createHash("sha256").update(text).digest("hex"),
  date: formatDate,
  log: ({ text }) => { console.error(text); return ""; },
};

// ---------- Work that takes time ----------

const slow = {
  async db({ list, later }, { env, waitUntil }) {
    const run = async () => {
      const results = await env.DB.batch(list.map(({ sql, args }) => env.DB.prepare(sql).bind(...args)));
      return results.map((r) => ({ rows: r.results ?? [], changes: r.meta.changes ?? 0 }));
    };
    if (!later) return run();
    waitUntil(run().catch((e) => console.error("Database work failed", e)));
    return [];
  },

  async post({ url, auth, body }, { waitUntil }) {
    waitUntil((async () => {
      const res = await fetch(url, { method: "POST", headers: { authorization: auth, "content-type": "application/json" }, body });
      if (!res.ok) console.error("Email failed", res.status, await res.text());
    })().catch((e) => console.error("Email failed", e)));
    return 1;
  },

  /** Keeps the body of this request as a file. Answers its size, or -1 when it is larger than `max`. */
  async store({ id, storage, max }, { env, request }) {
    const data = await readUpTo(request, max);
    if (!data) return -1;
    if (!data.length) return 0;
    if (storage === "r2") {
      await env.MEDIA.put(id, data);
    } else {
      const chunks = [];
      for (let i = 0; i * CHUNK < data.length; i++) {
        const part = Buffer.from(data.buffer, data.byteOffset + i * CHUNK, Math.min(CHUNK, data.length - i * CHUNK));
        chunks.push(env.DB.prepare("INSERT INTO file_chunks VALUES (?, ?, ?)").bind(id, i, part.toString("base64")));
      }
      await env.DB.batch(chunks);
    }
    return data.length;
  },

  async drop({ id }, { env }) {
    await env.MEDIA?.delete(id);
    return 1;
  },
};

/** The body of a request, or null when it is longer than `max`. */
async function readUpTo(request, max) {
  if (!request.body) return new Uint8Array(0);
  const parts = [];
  let size = 0;
  for await (const part of request.body) {
    size += part.length;
    if (size > max) return null;
    parts.push(part);
  }
  return parts.length === 1 ? parts[0] : new Uint8Array(Buffer.concat(parts));
}

async function openFile({ file, storage }, env) {
  if (storage === "r2") return (await env.MEDIA?.get(file))?.body ?? null;
  const { results } = await env.DB.prepare("SELECT data FROM file_chunks WHERE file_id = ? ORDER BY idx").bind(file).all();
  return Buffer.concat(results.map((r) => Buffer.from(r.data, "base64")));
}

// ---------- Running the site ----------

/**
 * Each request runs in its own instance, with its own memory: nothing can pass from one visitor to
 * another, and everything is released at the end. The compiled code is shared, so this is cheap.
 */
async function run(entry, inputs, scope) {
  let exports, reply = new Uint8Array(0), answer = null;
  const view = (at, length) => new Uint8Array(exports.memory.buffer, at >>> 0, length >>> 0);
  const read = (at, length) => decoder.decode(view(at, length));
  const keep = (text) => { reply = encoder.encode(text); return reply.length; };

  const instance = await WebAssembly.instantiate(site, {
    env: {
      cms_quick: (at, length) => { const q = JSON.parse(read(at, length)); return keep(quick[q.op](q)); },
      // The site waits here while the platform works, and other requests go on.
      cms_call: new WebAssembly.Suspending(async (at, length) => {
        const q = JSON.parse(read(at, length));
        try {
          return keep(JSON.stringify({ ok: await slow[q.op](q, scope) }));
        } catch (e) {
          return keep(JSON.stringify({ error: String(e?.message ?? e) }));
        }
      }),
      cms_read: (at, length) => { view(at, length).set(reply.subarray(0, length >>> 0)); },
      cms_respond: (head, headLength, body, bodyLength) => {
        answer = { ...JSON.parse(read(head, headLength)), body: view(body, bodyLength).slice() };
      },
    },
  });
  exports = instance.exports;
  exports.__wasm_call_ctors?.();
  const args = [];
  for (const bytes of inputs) {
    const at = exports.blood_alloc(Math.max(1, bytes.length), 16) >>> 0;
    if (!at) throw new Error("Out of memory");
    view(at, bytes.length).set(bytes);
    args.push(at, bytes.length);
  }
  await WebAssembly.promising(exports[entry])(...args);
  return answer;
}

function describe(request, env) {
  const url = new URL(request?.url ?? "https://scheduled.invalid/");
  const header = (name) => request?.headers.get(name) ?? "";
  return encoder.encode(JSON.stringify({
    method: request?.method === "HEAD" ? "GET" : request?.method ?? "GET",
    origin: url.origin, path: url.pathname, query: url.search.slice(1), now: Date.now(),
    ip: header("cf-connecting-ip") || "local", cookie: header("cookie"), from_origin: header("origin"), fetch_site: header("sec-fetch-site"),
    accept: header("accept"), language: header("accept-language"), kind: header("content-type"), length: Number(header("content-length")) || 0,
    file_name: header("x-file-name") || "file", members_only: header("x-members-only"),
    env: { setup_code: env.SETUP_CODE ?? "", email_key: env.RESEND_API_KEY ?? "", email_from: env.EMAIL_FROM ?? "", bucket: Boolean(env.MEDIA) },
  }));
}

const DOWN = "The site is not available right now. Please try again in a few minutes.";

export default {
  async fetch(request, env, execution) {
    const waitUntil = (p) => execution.waitUntil(p);
    try {
      let form = new Uint8Array(0);
      const upload = request.method === "POST" && new URL(request.url).pathname === "/files";
      if (request.body && !upload) {
        form = await readUpTo(request, MAX_FORM);
        if (!form) return new Response("Too much text", { status: 413 });
      }
      const answer = await run("cms_handle", [describe(request, env), form], { env, request, waitUntil });
      if (!answer) throw new Error("The site gave no answer");
      const body = answer.file ? await openFile(answer, env) : answer.body;
      return new Response(request.method === "HEAD" || answer.status === 303 ? null : body, { status: answer.status, headers: answer.headers });
    } catch (e) {
      console.error(e);
      return new Response(DOWN, { status: 500, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
    }
  },

  async scheduled(_event, env, execution) {
    await run("cms_scheduled", [describe(null, env)], { env, waitUntil: (p) => execution.waitUntil(p) });
  },
};
