// Tries every address in the source as a stranger and as a member without a role. Whoever adds a page
// has to say here that it is open to them, so a forgotten permission check fails a test.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { addMember, startSite } from "./site.js";

const src = new URL("../src/", import.meta.url);

/** [method, address] of every `c.on(…)`, with 1 for each id, every action by name, and "x" for anything else. */
async function addresses() {
  const found = [];
  for (const file of await readdir(src, { recursive: true })) {
    if (!file.endsWith(".blood")) continue;
    const text = await readFile(new URL(file, src), "utf8");
    const plugin = /cms\.Info \{\s*id: "(\w+)"/.exec(text)?.[1];
    const admin = text.search(/^ {4}fn admin\(/m);
    const actions = /\[([^\]]+)\], action\)/.exec(text)?.[1].match(/\w+/g);
    for (const m of text.matchAll(/c\.on\("(GET|POST)", "([^"]+)"\)/g)) {
      const prefix = !plugin ? "" : admin > 0 && m.index > admin ? `/admin/${plugin}` : `/${plugin}`;
      const path = (prefix + m[2]).replace(/(.)\/$/, "$1");
      for (const name of path.includes("{action}") ? actions.map((a) => path.replace("{action}", a)) : [path]) {
        found.push([m[1], name.replaceAll("{id}", "1").replace(/\{\w+\}/g, "x"), `${m[1]} ${name}`]);
      }
    }
  }
  return found;
}

let site, all;
before(async () => {
  site = await startSite();
  const admin = site.visitor();
  await admin.setup();
  await admin.post("/admin/forum", { name: "General", description: "", access: "guest", position: 0 });
  await admin.post("/forum/c/1/new", { title: "Topic", body: "Text" });
  await admin.post("/news/new", { title: "x", body: "Text", published: 1, members_only: 0 });
  await admin.post("/admin/pages/new", { title: "x", body: "Text", published: 1 });
  await admin.post("/events/new", { title: "Event", starts_at: "2030-05-01T19:30", rsvp: "members", max_party: 1, status: "published", members_only: 0 });
  await admin.post("/polls/new", { question: "Question?", options: "A\nB", members_only: 0 });
  await admin.post("/orgchart/new", { title: "President", people: "Ada" });
  await admin.post("/library/new", { title: "x", file: "https://example.com/x" });
  await site.visitor().post("/contact", { name: "x", email: "x@example.com", body: "x" });
  all = await addresses();
  assert.ok(all.length > 100, "the addresses were not found in the source");
});
after(() => site.stop());

const refused = (res) => res.status === 403 || (res.status === 303 && res.location.startsWith("/login"));
const same = (found, expected, who) => assert.deepEqual(found.sort(), expected.trim().split(/\s*\n\s*/).sort(),
  `What is open to ${who} changed. If that is right, change the list in test/access.test.js.`);

test("strangers reach only what is open to them", async () => {
  const open = [];
  for (const [method, path, name] of all) {
    const visitor = site.visitor();
    if (!refused(await (method === "GET" ? visitor.get(path) : visitor.post(path)))) open.push(name);
  }
  same(open, `
    GET /
    GET /search
    GET /setup
    POST /setup
    GET /login
    POST /login
    POST /login/salt
    POST /logout
    POST /text-size
    GET /register
    POST /register
    GET /verify/{token}
    POST /verify/{token}
    GET /invite/{token}
    POST /invite/{token}
    GET /forgot
    POST /forgot
    GET /reset/{token}
    POST /reset/{token}
    GET /files/{key}/{name}
    GET /contact
    POST /contact
    GET /events
    GET /events/calendar.ics
    GET /events/{id}
    GET /events/{id}/event.ics
    POST /events/{id}/guest
    GET /events/response/{token}
    POST /events/response/{token}
    GET /forum
    GET /forum/c/{id}
    GET /forum/t/{id}
    GET /forum/t/{id}/p/{id}
    GET /library
    GET /news
    GET /news/feed.xml
    GET /news/{slug}
    GET /orgchart
    GET /pages/{slug}
    GET /polls
    GET /polls/{id}`, "strangers");
});

test("members without a role reach only their own things besides", async () => {
  const admin = site.visitor();
  await admin.login("ada@example.com", "ada");
  const [ana, stranger] = [await addMember(site, admin, "Ana"), site.visitor()];
  const open = [];
  for (const [method, path, name] of all) {
    if (/^\/(account|setup|login|logout|register|verify|invite|forgot|reset)\b/.test(path)) continue; // For anyone, or only about yourself.
    const ask = (who) => (method === "GET" ? who.get(path) : who.post(path));
    if (refused(await ask(stranger)) && !refused(await ask(ana))) open.push(name);
  }
  same(open, `
    POST /preview
    GET /notifications
    GET /notifications/{id}
    POST /notifications/read
    POST /events/{id}/rsvp
    GET /forum/c/{id}/new
    POST /forum/c/{id}/new
    POST /forum/t/{id}
    POST /forum/t/{id}/follow
    GET /forum/p/{id}/report
    POST /forum/p/{id}/report
    GET /members
    GET /members/me
    POST /members/me
    GET /members/{id}
    POST /news/{slug}/comments
    POST /news/{slug}/comments/{id}/delete
    POST /polls/{id}`, "members");
});
