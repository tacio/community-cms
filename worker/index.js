// The platform side of the site. The site itself is written in Blood (see src/) and compiled to
// build/cms.wasm; this file gives it what WebAssembly cannot reach: the request, the database,
// stored files, email, random numbers, digests and time zones. src/core/host.blood is the other side.
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import site from "../build/cms.wasm";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
// Files in the database are cut into rows of this many bytes. In a backup each row is one SQL command,
// which D1 accepts only up to 100,000 bytes, and base64 makes the data a third longer.
const CHUNK = 72_000;
const ROWS_AT_ONCE = 10;
// The longest text the site accepts is 50,000 characters, which a form can write in 12 bytes each.
// Reading more would spend a whole request's processor time on something that is refused anyway.
const MAX_FORM = 700_000;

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
      return results.map((r) => JSON.stringify({ rows: r.results ?? [], changes: r.meta.changes ?? 0 })).join("\n");
    };
    if (!later) return run();
    waitUntil(run().catch((e) => console.error("Database work failed", e)));
    return "";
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
      const file = Buffer.from(data.buffer, data.byteOffset, data.length);
      const rows = [];
      for (let i = 0; i * CHUNK < file.length; i++) {
        rows.push([id, i, file.subarray(i * CHUNK, (i + 1) * CHUNK).toString("base64")]);
      }
      const inserts = [];
      while (rows.length) {
        const some = rows.splice(0, ROWS_AT_ONCE);
        inserts.push(env.DB.prepare(`INSERT INTO file_chunks VALUES ${some.map(() => "(?, ?, ?)").join(", ")}`).bind(...some.flat()));
      }
      await env.DB.batch(inserts);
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
 * An instance of the compiled site, with its own memory. It serves one request at a time, so visitors
 * who arrive together never share one. Starting an instance is slow, so a few are kept for later
 * requests. Between two requests the whole memory goes back to how it was before the first one, so
 * nothing of a visitor stays behind. After an error, or once it has grown large, an instance is
 * thrown away.
 */
class Site {
  scope = null;
  answer = null;
  reply = new Uint8Array(0);

  constructor() {
    const read = (at, length) => decoder.decode(this.view(at, length));
    const keep = (text) => { this.reply = encoder.encode(text); return this.reply.length; };
    const { exports } = new WebAssembly.Instance(site, {
      env: {
        cms_quick: (at, length) => { const q = JSON.parse(read(at, length)); return keep(quick[q.op](q)); },
        // The site waits here while the platform works, and other requests go on.
        cms_call: new WebAssembly.Suspending((at, length) => {
          const q = JSON.parse(read(at, length));
          if (!this.scope) return keep(rehearsal(q));
          return slow[q.op](q, this.scope).then((answer) => keep(String(answer)), (e) => keep(`!${e?.message ?? e}`));
        }),
        cms_read: (at, length) => { this.view(at, length).set(this.reply.subarray(0, length >>> 0)); },
        cms_respond: (head, headLength, body, bodyLength) => {
          this.answer = { ...JSON.parse(read(head, headLength)), body: this.view(body, bodyLength).slice() };
        },
      },
    });
    exports.__wasm_call_ctors?.();
    this.exports = exports;
    clean ??= new Uint8Array(exports.memory.buffer).slice();
    this.waiting = { cms_handle: WebAssembly.promising(exports.cms_handle), cms_scheduled: WebAssembly.promising(exports.cms_scheduled) };
  }

  /** Why the Blood code stopped. The engine only says "unreachable". */
  reason() {
    const at = this.exports.__blood_last_trap_ptr() >>> 0;
    const kind = at ? new DataView(this.exports.memory.buffer).getUint32(at, true) : 0;
    return STOPS[kind] ?? `reason ${kind}`;
  }

  view(at, length) { return new Uint8Array(this.exports.memory.buffer, at >>> 0, length >>> 0); }

  /** Copies the inputs in, as pairs of address and length. */
  place(inputs) {
    return inputs.flatMap((bytes) => {
      const at = this.exports.blood_alloc(Math.max(1, bytes.length), 16) >>> 0;
      if (!at) throw new Error("Out of memory");
      this.view(at, bytes.length).set(bytes);
      return [at, bytes.length];
    });
  }

  /** Erases everything about the request and keeps the instance for another one. */
  rest() {
    const memory = new Uint8Array(this.exports.memory.buffer);
    if (idle.length >= MAX_IDLE || memory.length > MAX_MEMORY) return;
    memory.set(clean);
    memory.fill(0, clean.length); // What was added while running starts as zeros.
    this.scope = this.answer = null;
    this.reply = new Uint8Array(0);
    idle.push(this);
  }
}

/** Blood's own numbers for why it stops, which may change with its version. */
const STOPS = [
  "unknown", "a number too large", "division by zero", "a shift out of range", "a place outside a list", "a broken requirement",
  "a broken promise", "out of memory", "too many steps", "a failed check", "text cut inside a character", "out of memory",
];
const MAX_IDLE = 8;
const MAX_MEMORY = 4 * 1024 * 1024;
const idle = [];
/** The memory of an instance that has not served anyone. The same for all of them. */
let clean;

async function run(entry, inputs, scope) {
  const instance = idle.pop() ?? new Site();
  instance.scope = scope;
  try {
    await instance.waiting[entry](...instance.place(inputs));
  } catch (e) {
    // Blood does not let an instance continue after this, so it is not kept.
    throw new Error(`The Blood code stopped: ${instance.reason()}`, { cause: e });
  }
  const { answer } = instance;
  instance.rest();
  return answer;
}

function describe(request, env) {
  // The platform has already tidied the address, so cutting it is enough: origin, path, query.
  const [, origin, path, query = ""] = /^([^/]+\/\/[^/]+)([^?#]*)\??([^#]*)/.exec(request?.url ?? "https://site.invalid/");
  const header = (name) => request?.headers.get(name) ?? "";
  return encoder.encode(JSON.stringify({
    method: request?.method === "HEAD" ? "GET" : request?.method ?? "GET",
    origin, path, query, now: Date.now(),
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
      const upload = request.method === "POST" && /^[^/]+\/\/[^/]+\/files(?:\?|$)/.test(request.url);
      if (request.body && !upload) {
        form = await readUpTo(request, MAX_FORM);
        if (!form) return new Response("Too much text", { status: 413 });
      }
      const answer = await run("cms_handle", [describe(request, env), form], { env, request, waitUntil });
      if (!answer) throw new Error("The site gave no answer");
      const body = answer.file ? await openFile(answer, env) : answer.body;
      return new Response(request.method === "HEAD" || answer.status === 303 ? null : body, { status: answer.status, headers: answer.headers });
    } catch (e) {
      console.error(request.method, new URL(request.url).pathname.replace(/[\w-]{32,}/g, "…"), e); // Links with a code stay out of the log.
      return new Response(DOWN, { status: 500, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
    }
  },

  async scheduled(_event, env, execution) {
    await run("cms_scheduled", [describe(null, env)], { env, waitUntil: (p) => execution.waitUntil(p) });
  },
};

// ---------- Warming up ----------

/** Stands in for the database during the rehearsal: a site with an address and nothing in it. */
function rehearsal({ list = [] }) {
  const settings = [{ key: "site.url", value: '"https://rehearsal.invalid"' }];
  return list.map(({ sql }) => JSON.stringify({ rows: sql.startsWith("SELECT key, value FROM settings") ? settings : [], changes: 0 })).join("\n");
}

// Code is compiled the first time it runs. Showing an empty home page while the Worker starts, before
// any request, keeps most of that work out of the first visitor's page.
try {
  const first = new Site();
  await first.waiting.cms_handle(...first.place([describe(null, {}), new Uint8Array(0)]));
  if (first.answer?.status !== 200) throw new Error(`Answered ${first.answer?.status}`);
  first.rest();
} catch (e) {
  console.error("Warming up failed", e); // The site still works, only slower at first.
}
