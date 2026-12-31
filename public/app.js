// Small enhancements. Pages work without this file, except for typing a password.
document.documentElement.classList.add("js");

const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");

// ---------- Passwords ----------
// Changing any of this locks everyone out of their account.
const ROUNDS = 600_000;

async function deriveKey(password, salt) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: ROUNDS }, material, 256));
}

for (const form of $$("form[data-password]")) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const password = form.querySelector('input[type="password"]:not([name])');
    const isNew = form.dataset.password === "new";
    if (isNew && password.value.length < 10) return alertIn(form, form.dataset.short);
    const button = form.querySelector("button:not([type])");
    button.disabled = true;
    try {
      let salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      if (!isNew) {
        const res = await fetch("/login/salt", { method: "POST", headers: { accept: "application/json" }, body: new URLSearchParams({ email: form.elements.email.value }) });
        const data = await res.json();
        if (!res.ok) return alertIn(form, data.error);
        salt = data.salt;
      }
      form.elements.salt.value = salt;
      form.elements.key.value = await deriveKey(password.value, salt);
      form.submit();
    } catch {
      alertIn(form, form.dataset.error);
    } finally {
      button.disabled = false;
    }
  });
}

function alertIn(form, text) {
  let box = form.querySelector(".flash[role=alert]");
  if (!box) {
    box = Object.assign(document.createElement("p"), { className: "flash" });
    box.setAttribute("role", "alert");
    form.prepend(box);
  }
  box.textContent = text;
}

// ---------- Uploads ----------

/** Shrinks photos before sending them, which saves space and data. */
async function shrink(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  const image = await createImageBitmap(file).catch(() => null);
  if (!image) return file;
  const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
  if (scale === 1 && file.size < 400_000) return file;
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((done) => canvas.toBlob(done, "image/webp", 0.82));
  if (!blob || blob.type !== "image/webp" || blob.size >= file.size) return file;
  return new File([blob], file.name.replace(/\.\w+$/, "") + ".webp", { type: "image/webp" });
}

async function upload(original) {
  const file = await shrink(original);
  const res = await fetch("/files", {
    method: "POST", body: file,
    headers: { accept: "application/json", "content-type": file.type || "application/octet-stream", "x-file-name": encodeURIComponent(file.name) },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

for (const box of $$("[data-uploader]")) {
  box.querySelector("input").addEventListener("change", async (event) => {
    const input = event.target;
    if (!input.files[0]) return;
    input.disabled = true;
    try { await upload(input.files[0]); location.reload(); } catch (e) { alertIn(box, e.message || box.dataset.error); input.disabled = false; }
  });
}

for (const field of $$("[data-file-field]")) {
  const [picker, hidden] = $$("input", field), button = field.closest("form").querySelector("button:not([type])");
  picker.addEventListener("change", async () => {
    hidden.value = "";
    if (!picker.files[0]) return;
    button.disabled = true;
    try { hidden.value = (await upload(picker.files[0])).url; } catch (e) { alertIn(field.closest("form"), e.message || field.dataset.error); picker.value = ""; }
    button.disabled = false;
  });
}

for (const field of $$("[data-image-field]")) {
  const picker = field.querySelector('input[type="file"]'), address = field.querySelector("input[name]");
  picker?.addEventListener("change", async () => {
    if (!picker.files[0]) return;
    try { address.value = (await upload(picker.files[0])).url; } catch (e) { alertIn(field, e.message || field.dataset.error); }
    picker.value = "";
  });
}

// ---------- Text editor ----------

for (const editor of $$("[data-editor]")) {
  const words = JSON.parse(editor.dataset.words), text = editor.querySelector("textarea");
  const toolbar = Object.assign(document.createElement("div"), { className: "toolbar" });
  const add = (label, run) => {
    const button = Object.assign(document.createElement("button"), { type: "button", textContent: words[label] });
    button.addEventListener("click", () => run(button));
    toolbar.append(button);
  };
  const insert = (value, start, end) => {
    text.focus();
    text.setRangeText(value, text.selectionStart, text.selectionEnd, "end");
    if (start !== undefined) text.setSelectionRange(text.selectionEnd - value.length + start, text.selectionEnd - value.length + end);
  };
  const selected = () => text.value.slice(text.selectionStart, text.selectionEnd);
  const wrap = (mark) => () => { const s = selected(); insert(mark + s + mark, mark.length, mark.length + s.length); };
  const prefix = (mark) => () => {
    text.selectionStart = text.value.lastIndexOf("\n", text.selectionStart - 1) + 1;
    insert(selected().split("\n").map((line) => mark + line).join("\n"));
  };
  add("Bold", wrap("**"));
  add("Italic", wrap("*"));
  add("Heading", prefix("## "));
  add("List", prefix("- "));
  add("Quote", prefix("> "));
  add("Link", () => { const s = selected() || words.Link; insert(`[${s}](https://)`, s.length + 3, s.length + 11); });
  if (editor.dataset.upload) {
    const picker = Object.assign(document.createElement("input"), { type: "file", hidden: true });
    const send = async (file) => {
      const note = `[${words["Uploading…"]}]`;
      insert(note);
      let result;
      try {
        const f = await upload(file);
        const name = f.name.replace(/[[\]]/g, "");
        result = `${/\.(png|jpe?g|webp|gif)$/i.test(f.name) ? "!" : ""}[${name}](${f.url})`;
      } catch (e) { result = `[${e.message || words["Upload failed"]}]`; }
      text.value = text.value.replace(note, () => result);
    };
    picker.addEventListener("change", () => { if (picker.files[0]) send(picker.files[0]); picker.value = ""; });
    text.addEventListener("paste", (e) => { if (e.clipboardData.files[0]) { e.preventDefault(); send(e.clipboardData.files[0]); } });
    text.addEventListener("drop", (e) => { if (e.dataTransfer.files[0]) { e.preventDefault(); send(e.dataTransfer.files[0]); } });
    editor.append(picker);
    add("Image", () => picker.click());
  }
  const preview = Object.assign(document.createElement("div"), { className: "preview prose", hidden: true });
  text.after(preview);
  add("Preview", async (button) => {
    if (preview.hidden) {
      const res = await fetch("/preview", { method: "POST", body: new URLSearchParams({ text: text.value }) });
      preview.innerHTML = res.ok ? await res.text() : ""; // Sanitised on the server, same as published text.
    }
    preview.hidden = !preview.hidden;
    text.hidden = !preview.hidden;
    button.textContent = preview.hidden ? words.Preview : words.Write;
  });
  text.before(toolbar);
}

// ---------- Small things ----------

for (const form of $$("form[data-confirm]")) {
  form.addEventListener("submit", (event) => { if (!confirm(form.dataset.confirm)) event.preventDefault(); });
}
for (const button of $$("[data-copy]")) {
  button.addEventListener("click", async () => {
    const input = button.parentElement.querySelector("input");
    input.select();
    await navigator.clipboard.writeText(input.value);
    button.textContent = button.dataset.done;
  });
}
for (const link of $$("[data-back]")) {
  link.addEventListener("click", (event) => { event.preventDefault(); history.back(); });
}
for (const input of $$("[data-timezone]")) input.value = Intl.DateTimeFormat().resolvedOptions().timeZone;
const menu = document.querySelector(".menu-button");
menu?.addEventListener("click", () => {
  menu.setAttribute("aria-expanded", String(document.getElementById("site-nav").classList.toggle("open")));
});

// ---------- Dates ----------
// Browsers write dates in the language of the browser, whatever the page says. This shows them in the
// language of the site. The original field stays in the form, hidden, and is what gets sent.

const locale = document.documentElement.lang;
const inUtc = (options) => new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
const numeric = inUtc({ year: "numeric", month: "2-digit", day: "2-digit" });
const clock = inUtc({ timeStyle: "short" });
const dateOrder = numeric.formatToParts(0).map((p) => p.type).filter((type) => type !== "literal");
const usesAmPm = clock.resolvedOptions().hour12;
const DAY = 86_400_000;
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/** "1/5/2030", "01052030" or "1.5.30" as "2030-05-01", in the order of the language. "" when it is not a date. */
function readDate(text) {
  let parts = text.match(/\d+/g) ?? [];
  if (parts.length === 1 && parts[0].length === 8) {
    let at = 0;
    parts = dateOrder.map((type) => parts[0].slice(at, at += type === "year" ? 4 : 2));
  }
  if (parts.length !== 3) return "";
  const { year, month, day } = Object.fromEntries(dateOrder.map((type, i) => [type, parts[i]]));
  if (![2, 4].includes(year.length) || month.length > 2 || day.length > 2) return "";
  const iso = `${year.padStart(4, "20")}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const ms = Date.parse(iso + "T00:00Z");
  return !Number.isNaN(ms) && isoDay(ms) === iso && iso >= "1970" && iso < "2199" ? iso : ""; // 31 April would become 1 May.
}

/** "19:30", "19h30", "1930", "19h" or "7:30 pm" as "19:30". "" when it is not a time. */
function readTime(text) {
  const [, h, m = "00", half] = /^(\d{1,2})(?:\s*[:h.]?\s*(\d{2}))?\s*(?:h|([ap])\.?\s?m\.?)?$/i.exec(text.trim()) ?? [];
  if (!h || m > 59 || h > 23 || (half && (h < 1 || h > 12))) return "";
  const hour = half ? (h % 12) + (half.toLowerCase() === "p" ? 12 : 0) : Number(h);
  return `${String(hour).padStart(2, "0")}:${m}`;
}

const make = (tag, properties, ...children) => {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children);
  return element;
};

for (const field of $$("[data-moment]")) {
  const words = JSON.parse(field.dataset.words), original = field.querySelector("input"), required = original.required;
  const example = Date.UTC(new Date().getFullYear(), 11, 31, 19, 30);
  const date = make("input", { id: original.id, placeholder: words.pattern, autocomplete: "off", inputMode: "numeric", required });
  const time = make("input", { placeholder: clock.format(example), autocomplete: "off", inputMode: usesAmPm ? "text" : "numeric", ariaLabel: `${field.querySelector("label").textContent}: ${words.time}` });
  const opener = make("button", { type: "button", className: "secondary", ariaLabel: words.open, ariaExpanded: "false" });
  opener.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4"/></svg>';
  const row = make("div", { className: "moment" }, date, opener, time);
  original.removeAttribute("id");
  original.required = false;
  original.hidden = true;
  original.after(row);

  const show = () => {
    const [day, hour] = original.value.split("T");
    date.value = day ? numeric.format(Date.parse(day + "T00:00Z")) : "";
    time.value = hour ? clock.format(Date.parse(`1970-01-01T${hour.slice(0, 5)}Z`)) : "";
    check();
  };
  const check = () => {
    const day = readDate(date.value), hour = readTime(time.value), empty = !date.value.trim() && !time.value.trim();
    date.setCustomValidity(day || (empty && !required) ? "" : words.badDate.replace("{date}", numeric.format(example)));
    time.setCustomValidity(hour || (empty && !required) ? "" : words.badTime.replace("{time}", clock.format(example)));
    original.value = day && hour ? `${day}T${hour}` : "";
  };
  for (const input of [date, time]) input.addEventListener("input", check);
  date.addEventListener("change", () => { const day = readDate(date.value); if (day) date.value = numeric.format(Date.parse(day + "T00:00Z")); });
  time.addEventListener("change", () => { const hour = readTime(time.value); if (hour) time.value = clock.format(Date.parse(`1970-01-01T${hour}Z`)); });
  show();
  // Going back to a form restores the original field, sometimes after this script ran.
  addEventListener("pageshow", () => { if (original.value) show(); });
  calendar({ field, row, date, time, opener, words, required, check });
}

/** The month that opens under a date. Arrows, Page Up, Page Down, Home and End move through the days. */
function calendar({ field, row, date, time, opener, words, required, check }) {
  const title = inUtc({ month: "long", year: "numeric" }), full = inUtc({ dateStyle: "full" });
  const language = new Intl.Locale(locale), week = language.getWeekInfo?.() ?? language.weekInfo;
  const firstDay = (week?.firstDay ?? 7) % 7;
  const today = () => { // On the clocks of the site.
    const p = Object.fromEntries(new Intl.DateTimeFormat("en", { timeZone: field.dataset.tz, year: "numeric", month: "numeric", day: "numeric" }).formatToParts().map((x) => [x.type, x.value]));
    return Date.UTC(p.year, p.month - 1, p.day);
  };
  let box, shown; // The day that the keyboard is on.

  const close = (focus) => {
    if (!box) return;
    box.remove();
    box = undefined;
    opener.ariaExpanded = "false";
    focus?.focus();
  };
  const choose = (ms) => {
    date.value = ms === undefined ? "" : numeric.format(ms);
    if (ms === undefined) time.value = "";
    check();
    close(ms === undefined || time.value ? opener : time);
  };
  const months = (ms, n) => {
    const d = new Date(ms), last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0));
    return Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(d.getUTCDate(), last.getUTCDate()));
  };
  const start = (ms) => ms - ((new Date(ms).getUTCDay() - firstDay + 7) % 7) * DAY;

  const draw = (ms, focus = true) => {
    shown = ms;
    const month = new Date(ms).getUTCMonth(), chosen = readDate(date.value), now = today();
    const first = start(ms - (new Date(ms).getUTCDate() - 1) * DAY);
    const step = (label, sign, n) => {
      const button = make("button", { type: "button", ariaLabel: label, textContent: sign });
      button.addEventListener("click", () => { draw(months(shown, n), false); box.querySelector(`[aria-label="${label}"]`).focus(); });
      return button;
    };
    const names = make("tr", {}, ...Array.from({ length: 7 }, (_, i) => {
      const day = first + i * DAY;
      return make("th", { scope: "col", abbr: inUtc({ weekday: "long" }).format(day), textContent: inUtc({ weekday: "narrow" }).format(day) });
    }));
    const rows = [];
    for (let day = first; day === first || new Date(day).getUTCMonth() === month; day += 7 * DAY) {
      rows.push(make("tr", {}, ...Array.from({ length: 7 }, (_, i) => {
        const at = day + i * DAY;
        if (new Date(at).getUTCMonth() !== month) return make("td", {});
        const button = make("button", { type: "button", textContent: new Date(at).getUTCDate(), ariaLabel: full.format(at), ariaPressed: String(isoDay(at) === chosen), tabIndex: at === ms ? 0 : -1 });
        if (at === now) button.ariaCurrent = "date";
        button.addEventListener("click", () => choose(at));
        return make("td", {}, button);
      })));
    }
    const foot = make("div", { className: "calendar-foot" }, make("button", { type: "button", textContent: words.today, onclick: () => choose(today()) }));
    if (!required) foot.append(make("button", { type: "button", textContent: words.clear, onclick: () => choose() }));
    box.replaceChildren(
      make("div", { className: "calendar-head" }, step(words.previous, "‹", -1), make("strong", { ariaLive: "polite", textContent: title.format(ms) }), step(words.next, "›", 1)),
      make("table", {}, make("thead", {}, names), make("tbody", {}, ...rows)), foot,
    );
    if (focus) box.querySelector('td [tabindex="0"]').focus();
  };

  opener.addEventListener("click", () => {
    if (box) return close(opener);
    box = make("div", { className: "calendar", role: "dialog", ariaLabel: words.open });
    row.append(box);
    opener.ariaExpanded = "true";
    const day = readDate(date.value);
    draw(day ? Date.parse(day + "T00:00Z") : today());
    const over = box.getBoundingClientRect().right - document.documentElement.clientWidth + 8;
    if (over > 0) box.style.left = `${-over}px`;
    box.scrollIntoView({ block: "nearest" });
  });
  row.addEventListener("keydown", (event) => {
    if (!box) return;
    if (event.key === "Escape") return close(opener);
    if (!event.target.closest("td")) return;
    const to = {
      ArrowLeft: shown - DAY, ArrowRight: shown + DAY, ArrowUp: shown - 7 * DAY, ArrowDown: shown + 7 * DAY,
      Home: start(shown), End: start(shown) + 6 * DAY, PageUp: months(shown, event.shiftKey ? -12 : -1), PageDown: months(shown, event.shiftKey ? 12 : 1),
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    draw(to);
  });
  document.addEventListener("pointerdown", (event) => { if (box && !row.contains(event.target)) close(); });
  row.addEventListener("focusout", (event) => { if (box && event.relatedTarget && !row.contains(event.relatedTarget)) close(); });
}
