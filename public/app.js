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
