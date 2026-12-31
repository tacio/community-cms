import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { addMember, password, startSite } from "./site.js";

let site, admin;
before(async () => {
  site = await startSite();
  admin = site.visitor();
});
after(() => site.stop());

test("a new site is claimed once, with the code", async () => {
  assert.equal((await admin.get("/")).location, "/setup");
  assert.equal((await admin.post("/setup", { code: "wrong", site: "x", name: "x", email: "x@example.com", ...password("x") })).status, 422);
  assert.equal((await admin.setup()).location, "/admin");
  assert.equal((await admin.get("/admin/settings")).status, 200);
  const other = site.visitor();
  assert.equal((await other.setup()).status, 404);
});

test("several first requests at the same time prepare the database once", async () => {
  const fresh = await startSite();
  const answers = await Promise.all(Array.from({ length: 8 }, () => fresh.visitor().get("/login")));
  assert.deepEqual(new Set(answers.map((a) => a.status)), new Set([200]));
  await fresh.stop();
});

test("every admin page and plugin page opens", async () => {
  for (const path of ["/admin", "/admin/users", "/admin/users/1", "/admin/roles", "/admin/roles/member", "/admin/files", "/admin/plugins", "/admin/plugins/events", "/admin/settings", "/admin/audit",
    "/admin/pages", "/admin/pages/new", "/admin/forum", "/admin/forum/reports", "/admin/contact", "/account", "/notifications", "/search?q=test", "/news", "/news/new", "/news/feed.xml", "/events", "/events?past=1",
    "/events/new", "/events/calendar.ics", "/forum", "/polls", "/polls/new", "/library", "/library/new", "/members", "/members/me", "/orgchart", "/orgchart/new", "/contact", "/theme.css", "/"]) {
    assert.equal((await admin.get(path)).status, 200, path);
  }
});

test("pages for people without an account have their forms", async () => {
  const fresh = await startSite();
  assert.match((await fresh.visitor().get("/setup")).text, /<form[^>]* data-password="new"/);
  await fresh.stop();
  const v = site.visitor();
  for (const path of ["/login", "/register", "/contact"]) assert.match((await v.get(path)).text, /<form method="post"[^>]*>[\s\S]*name="email"[\s\S]*<\/form>/, path);
  assert.match((await v.get("/login")).text, /<input type="password"/);
});

test("people who visit at the same time only see their own pages", async () => {
  const names = ["Zuleica", "Quirino", "Wanderley"];
  const people = [];
  for (const name of names) people.push(await addMember(site, admin, name));
  await Promise.all(people.flatMap((person, i) => [1, 2, 3].map(async () => {
    for (let n = 0; n < 15; n++) {
      const { text } = await person.get("/account");
      assert.deepEqual(names.filter((name) => text.includes(name)), [names[i]]);
      assert.equal((await site.visitor().get("/account")).status, 303);
    }
  })));
});

test("nothing about a visitor stays in memory", async (t) => {
  const fresh = await startSite({}, undefined, { memory: true });
  t.after(() => fresh.stop());
  const ada = fresh.visitor();
  await ada.setup();
  assert.match((await ada.get("/account")).text, /ada@example\.com/);
  await ada.post("/contact", { name: "Ada", email: "ada@example.com", body: "Only for the organizers" });
  assert.match((await ada.get("/admin/contact")).text, /Only for the organizers/);
  await Promise.all(Array.from({ length: 6 }, () => ada.get("/account")));
  const [session] = ada.cookies.values();
  const text = [session, "ada@example.com", "Only for the organizers", password("ada").key, "users.manage"];
  const answer = JSON.parse((await fresh.visitor().get(`/find-in-memory?${new URLSearchParams(text.map((x) => ["text", x]))}`)).text);
  assert.ok(answer.instances > 1);
  // The names of permissions are part of the program, so this one shows that the search works.
  assert.deepEqual(answer.found, ["users.manage"]);
});

test("log in, wrong password, log out, open redirects", async () => {
  const v = site.visitor();
  assert.equal((await v.login("ada@example.com", "nope")).status, 422);
  assert.equal((await v.login("ada@example.com", "ada", "//evil.example")).location, "/");
  assert.equal((await v.get("/account")).status, 200);
  await v.post("/logout");
  assert.match((await v.get("/account")).location, /^\/login\?next=%2Faccount/);
});

test("repeated wrong passwords are blocked", async () => {
  const v = site.visitor();
  let last;
  for (let i = 0; i < 12; i++) last = await v.login("bob@example.com", "nope");
  assert.match(last.text, /Too many attempts/);
  await site.db.prepare("DELETE FROM rate_limits").run();
});

test("the salt endpoint does not reveal who has an account", async () => {
  const v = site.visitor();
  const ask = async (email) => JSON.parse((await v.post("/login/salt", { email })).text).salt;
  assert.match(await ask("nobody@example.com"), /^[0-9a-f]{32}$/);
  assert.equal(await ask("nobody@example.com"), await ask("nobody@example.com"));
});

test("forms from other sites are refused", async () => {
  assert.equal((await admin.post("/logout", {}, { origin: "https://evil.example" })).status, 403);
  assert.equal((await admin.request("/logout", { method: "POST", headers: { origin: "" } })).status, 403);
});

test("registration waits for approval", async () => {
  const v = site.visitor();
  await v.post("/register", { name: "Bia", email: "bia@example.com", ...password("bia") });
  assert.match((await v.login("bia@example.com", "bia")).text, /waiting for approval/);
  assert.match((await admin.get("/admin")).text, /People waiting for approval/);
  const { id } = await site.db.prepare("SELECT id FROM users WHERE email = 'bia@example.com'").first();
  await admin.post(`/admin/users/${id}/approve`);
  assert.equal((await v.login("bia@example.com", "bia")).status, 303);
  assert.equal((await v.get("/admin")).status, 403);
});

test("an invitation works once", async () => {
  const link = /value="https:\/\/site\.test(\/invite\/\w+)"/.exec((await admin.post("/admin/invites", { role: "editor" })).text)[1];
  const v = site.visitor();
  assert.equal((await v.post(link, { name: "Edu", email: "edu@example.com", ...password("edu") })).status, 303);
  assert.equal((await v.get("/admin/pages")).status, 200);
  assert.equal((await site.visitor().post(link, { name: "Eve", email: "eve@example.com", ...password("eve") })).status, 422);
  assert.equal(await site.db.prepare("SELECT 1 FROM users WHERE email = 'eve@example.com'").first(), null);
});

test("nobody can gain more power than they have", async () => {
  await admin.post("/admin/roles", { name: "Helper" });
  await admin.post("/admin/roles/helper", { permission: ["users.view", "users.manage", "roles.assign", "roles.manage"] });
  const helper = await addMember(site, admin, "Hugo", ["helper"]);
  const member = await addMember(site, admin, "Mia");
  assert.equal((await helper.post("/admin/users/1/reset")).status, 403, "reset an administrator's password");
  assert.equal((await helper.post("/admin/users/1/suspend")).status, 403, "suspend an administrator");
  assert.equal((await helper.post(`/admin/users/${helper.id}/roles`, { role: ["helper", "admin"] })).status, 403, "become administrator");
  assert.equal((await helper.post("/admin/invites", { role: "admin" })).status, 403, "invite an administrator");
  assert.equal((await helper.post(`/admin/users/${member.id}/reset`)).status, 200, "help a plain member");
  await helper.post("/admin/roles/editor", { permission: ["settings.manage", "users.view"] });
  const { results } = await site.db.prepare("SELECT permission FROM role_permissions WHERE role_id = 'editor'").all();
  const granted = results.map((r) => r.permission);
  assert.ok(granted.includes("users.view") && !granted.includes("settings.manage"), "grant only what they hold");
  assert.ok(granted.includes("files.manage"), "leave alone what they do not hold");
});

test("the last administrator cannot leave", async () => {
  assert.equal((await admin.post("/account/delete")).status, 422);
  assert.equal((await admin.post("/admin/users/1/suspend")).status, 422);
  assert.equal((await admin.post("/admin/users/1/roles", {})).status, 422);
});

test("suspending logs the person out, and a reset link works once", async () => {
  const v = await addMember(site, admin, "Rui");
  const link = /value="https:\/\/site\.test(\/reset\/\w+)"/.exec((await admin.post(`/admin/users/${v.id}/reset`)).text)[1];
  assert.equal((await v.post(link, password("new"))).location, "/login");
  assert.equal((await v.get("/account")).status, 303, "old sessions end");
  assert.equal((await v.post(link, password("again"))).status, 422);
  assert.equal((await v.login("rui@example.com", "new")).status, 303);
  await admin.post(`/admin/users/${v.id}/suspend`);
  assert.equal((await v.get("/account")).status, 303);
  assert.match((await v.login("rui@example.com", "new")).text, /suspended/);
});

test("erasing an account removes personal data", async () => {
  const v = await addMember(site, admin, "Leo");
  await v.post("/members/me", { visible: 1, headline: "Teacher" });
  assert.match((await admin.get("/members")).text, /Teacher/);
  await v.post("/account/delete");
  const row = await site.db.prepare("SELECT * FROM users WHERE id = ?").bind(v.id).first();
  assert.deepEqual([row.name, row.status, row.password_hash], ["", "deleted", null]);
  assert.equal(await site.db.prepare("SELECT 1 FROM member_profiles WHERE user_id = ?").bind(v.id).first(), null);
});

test("uploads come back intact, and private ones need an account", async () => {
  const data = Buffer.alloc(2_000_000, "abcdefg");
  const up = await admin.request("/files", { method: "POST", body: data, headers: { "content-type": "text/html", "x-file-name": "a%20b.html" } });
  const { url, id } = JSON.parse(up.text);
  const res = await site.mf.dispatchFetch("https://site.test" + url);
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(data));
  assert.match(res.headers.get("content-disposition"), /^attachment/, "HTML is never shown as a page");
  const { longest } = await site.db.prepare("SELECT max(length(data)) AS longest FROM file_chunks").first();
  assert.ok(longest < 99_000, "a longer row could not be loaded back from a backup");
  await site.db.prepare("UPDATE files SET members_only = 1 WHERE id = ?").bind(id).run();
  assert.equal((await site.visitor().get(url)).status, 303);
  const big = await admin.request("/files", { method: "POST", body: Buffer.alloc(3_100_000), headers: { "content-type": "text/plain", accept: "application/json" } });
  assert.equal(big.status, 422);
  const nobody = await site.visitor().request("/files", { method: "POST", body: "x", headers: { accept: "application/json" } });
  assert.equal(nobody.status, 403);
});

test("the longest text fits in a form, and larger forms are refused unread", async () => {
  assert.equal((await admin.post("/preview", { text: "\u{1F600}".repeat(50_000) })).status, 200);
  assert.equal((await site.visitor().post("/search", { text: "x".repeat(700_000) })).status, 413);
});

test("a backup can be loaded back: no table comes before one that it refers to", async () => {
  const { results } = await site.db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY rowid").all();
  const seen = new Set();
  for (const { name, sql } of results) {
    seen.add(name);
    for (const [, other] of sql.matchAll(/REFERENCES (\w+)/g)) assert.ok(seen.has(other), `${name} refers to ${other}`);
  }
  assert.ok(seen.has("rsvps"));
});

test("text from people cannot run scripts", async () => {
  const { text } = await admin.post("/preview", { text: "<script>alert(1)</script> [x](javascript:alert(1)) **ok**" });
  assert.ok(!/<script|href="javascript/i.test(text) && text.includes("<strong>ok</strong>"));
});

test("a plugin can be turned off and on without losing content", async () => {
  await admin.post("/polls/new", { question: "Tea or coffee?", options: "Tea\nCoffee", members_only: 0 });
  await admin.post("/admin/plugins/polls/toggle", { on: 0 });
  assert.equal((await admin.get("/polls")).status, 404);
  assert.ok(!(await admin.get("/")).text.includes("/polls"));
  await admin.post("/admin/plugins/polls/toggle", { on: 1 });
  assert.match((await admin.get("/polls")).text, /Tea or coffee/);
});

test("a members-only site shows nothing to visitors", async () => {
  const settings = { "site.name": "Test", "site.color": "#336699", "site.locale": "pt-BR", "site.tz": "America/Sao_Paulo", "site.url": "https://site.test", "site.registration": "closed", "site.private": 1 };
  assert.equal((await admin.post("/admin/settings", settings)).status, 303);
  const v = site.visitor();
  for (const path of ["/", "/news", "/events/calendar.ics", "/search?q=a"]) assert.equal((await v.get(path)).status, 303, path);
  assert.equal((await v.post("/contact", { name: "x", email: "x@example.com", body: "x" })).status, 303);
  const login = await v.get("/login");
  assert.match(login.text, /Entrar/);
  assert.ok(!login.text.includes('href="/news"'));
});

test("the size of the text is kept on the device", async () => {
  const v = site.visitor();
  assert.match((await v.get("/login")).text, /<html [^>]*data-text="1"/);
  assert.equal((await v.post("/text-size", { size: "3", next: "/login?next=/events" })).location, "/login?next=/events");
  assert.match((await v.get("/login")).text, /<html [^>]*data-text="3"/);
  assert.equal((await v.post("/text-size", { size: "9", next: "https://evil.example" })).location, "/");
  assert.match((await v.get("/login")).text, /data-text="1"/);
});

test("the browser script learns where to go and which field is wrong", async () => {
  const json = { accept: "application/json" };
  const v = site.visitor();
  const wrong = await v.post("/login", { email: "ada@example.com", ...password("nope") }, json);
  assert.deepEqual([wrong.status, JSON.parse(wrong.text).field], [422, "password"]);
  assert.ok(JSON.parse(wrong.text).error);
  assert.equal(JSON.parse((await v.post("/login", { email: "ada", ...password("ada") }, json)).text).field, "email");
  const right = await v.post("/login", { email: "ada@example.com", next: "/events", ...password("ada") }, json);
  assert.deepEqual([right.status, right.location, JSON.parse(right.text)], [200, null, { go: "/events" }]);
  assert.equal((await v.get("/account")).status, 200, "the answer also carried the session");
  const late = await site.visitor().post("/account", { name: "x" }, json);
  assert.equal(late.status, 403);
  assert.match(JSON.parse(late.text).error, /no longer logged in|não está mais conectado/);
});

test("help is at the end of every page, also on a members-only site", async () => {
  const v = site.visitor();
  assert.match((await admin.get("/no-such-page")).text, /<section id=["']help["'][\s\S]*href=["']\/contact["']/);
  const save = (key, value) => site.db.prepare("INSERT OR REPLACE INTO settings VALUES (?, ?)").bind(key, JSON.stringify(value)).run();
  await save("site.help_phone", "(212) 555-0100");
  await save("site.help_whatsapp", "+55 11 91234-5678");
  await save("site.private", "1");
  const { text } = await v.get("/login");
  assert.match(text, /href=["']tel:\+?(55)?2125550100["']/);
  assert.match(text, /href=["']https:\/\/wa\.me\/5511912345678["']/);
  assert.doesNotMatch(text, /href=["']\/contact["']/, "the form is not open to strangers here");
  await site.db.prepare("DELETE FROM settings WHERE key IN ('site.help_phone', 'site.help_whatsapp', 'site.private')").run();
});
