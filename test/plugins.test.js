import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { addMember, startSite } from "./site.js";

let site, admin, ana, beto, caio;
before(async () => {
  site = await startSite();
  admin = site.visitor();
  await admin.setup();
  [ana, beto, caio] = [await addMember(site, admin, "Ana"), await addMember(site, admin, "Beto"), await addMember(site, admin, "Caio")];
});
after(() => site.stop());

const DAY = 86_400_000;
/** Local time in São Paulo (UTC-3), as the date field sends it. */
const local = (ms) => new Date(ms - 3 * 3_600_000).toISOString().slice(0, 16);
const newEvent = async (fields) => {
  const res = await admin.post("/events/new", { title: "Meeting", starts_at: local(Date.now() + 3 * DAY), rsvp: "members", max_party: 1, status: "published", members_only: 0, ...fields });
  assert.equal(res.status, 303, res.text);
  return res.location;
};
const status = async (event, user) => (await site.db.prepare("SELECT status FROM rsvps WHERE event_id = ? AND user_id = ?").bind(event.split("/")[2], user.id).first())?.status;

test("event times are kept in the site's time zone", async () => {
  const event = await newEvent({ starts_at: "2030-05-01T19:30" });
  const row = await site.db.prepare("SELECT starts_at FROM events WHERE id = ?").bind(event.split("/")[2]).first();
  assert.equal(new Date(row.starts_at).toISOString(), "2030-05-01T22:30:00.000Z");
  assert.match((await admin.get(event + "/edit")).text, /value="2030-05-01T19:30"/);
  assert.match((await ana.get(event + "/event.ics")).text, /DTSTART:20300501T223000Z/);
});

test("seats, waitlist and automatic promotion", async () => {
  const event = await newEvent({ capacity: 2, max_party: 2 });
  await ana.post(event + "/rsvp", { answer: "going", party: 1 });
  await beto.post(event + "/rsvp", { answer: "going", party: 2 });
  assert.deepEqual([await status(event, ana), await status(event, beto)], ["going", "waitlist"]);
  await caio.post(event + "/rsvp", { answer: "going", party: 1 });
  assert.equal(await status(event, caio), "going", "a free seat goes to whoever fits");
  assert.equal((await ana.post(event + "/rsvp", { answer: "going", party: 2 })).status, 422, "asking for too many seats");
  assert.equal(await status(event, ana), "going", "keeps the seat");
  await ana.post(event + "/rsvp", { answer: "declined", party: 1 });
  assert.equal(await status(event, beto), "waitlist");
  await caio.post(event + "/rsvp", { answer: "declined", party: 1 });
  assert.equal(await status(event, beto), "going");
  assert.match((await beto.get("/notifications")).text, /You have a seat at “Meeting”/);
});

test("many people answering at once never overbook", async () => {
  const event = await newEvent({ capacity: 5, rsvp: "anyone" });
  await Promise.all(Array.from({ length: 15 }, (_, i) => site.visitor().post(event + "/guest", { name: `G${i}`, email: `g${i}@example.com`, answer: "going" })));
  const row = await site.db.prepare("SELECT SUM(status = 'going') AS going, SUM(status = 'waitlist') AS waiting FROM rsvps WHERE event_id = ?").bind(event.split("/")[2]).first();
  assert.deepEqual([row.going, row.waiting], [5, 10]);
  await site.db.prepare("DELETE FROM rate_limits").run();
});

test("guests respond without an account and change it with their link", async () => {
  const event = await newEvent({ rsvp: "anyone" });
  const guest = site.visitor();
  const { location } = await guest.post(event + "/guest", { name: "=Gil", email: "gil@example.com", answer: "going" });
  assert.match(location, /^\/events\/response\/\w+$/);
  assert.equal((await site.visitor().post(event + "/guest", { name: "Other", email: "gil@example.com", answer: "declined" })).status, 422, "same email again");
  await guest.post(location, { answer: "maybe" });
  assert.match((await admin.get(event + "/attendees")).text, /Maybe/);
  assert.match((await admin.get(event + "/attendees.csv")).text, /'=Gil/, "spreadsheet formulas are defused");
  assert.equal((await ana.get(event + "/attendees")).status, 403);
  const members = await newEvent({ rsvp: "members" });
  assert.equal((await guest.post(members + "/guest", { name: "x", email: "x@example.com", answer: "going" })).status, 422);
});

test("closed, draft and members-only events", async () => {
  const late = await newEvent({ deadline: local(Date.now() - DAY) });
  assert.equal((await ana.post(late + "/rsvp", { answer: "going" })).status, 422);
  const draft = await newEvent({ status: "draft", title: "Secret plan" });
  assert.equal((await ana.get(draft)).status, 404);
  assert.ok(!(await ana.get("/events")).text.includes("Secret plan") && (await admin.get("/events")).text.includes("Secret plan"));
  const inside = await newEvent({ members_only: 1, title: "Inside" });
  assert.equal((await site.visitor().get(inside)).status, 303);
  assert.ok(!(await site.visitor().get("/events/calendar.ics")).text.includes("Inside"));
});

test("check-in, cancellation notice and reminder", async () => {
  const event = await newEvent({ starts_at: local(Date.now() + DAY / 2), title: "Dinner" });
  await ana.post(event + "/rsvp", { answer: "going" });
  const { id } = await site.db.prepare("SELECT id FROM rsvps WHERE user_id = ? AND event_id = ?").bind(ana.id, event.split("/")[2]).first();
  await admin.post(`${event}/checkin/${id}`, { on: 1 });
  assert.match((await admin.get(event + "/attendees")).text, /1 confirmed, 1 arrived/);
  await site.cron();
  await site.cron();
  const count = await site.db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND text LIKE 'Reminder%'").bind(ana.id).first();
  assert.equal(count.n, 1);
  await admin.post(event + "/edit", { title: "Dinner", starts_at: local(Date.now() + DAY / 2), rsvp: "members", status: "cancelled", max_party: 1 });
  assert.match((await ana.get("/notifications")).text, /“Dinner” was cancelled/);
});

test("forum: posting, notifications, closing and private categories", async () => {
  await admin.post("/admin/forum", { name: "General", access: "guest" });
  await admin.post("/admin/forum", { name: "Board", access: "editor" });
  const topic = (await ana.post("/forum/c/1/new", { title: "Hello", body: "First!" })).location;
  await beto.post(topic, { body: "Welcome" });
  assert.match((await ana.get("/notifications")).text, /New reply in “Hello”/);
  assert.match((await site.visitor().get(topic)).text, /Welcome/);
  assert.equal((await site.visitor().post(topic, { body: "x" })).status, 303, "visitors must log in");

  assert.equal((await beto.post("/forum/p/1/edit", { body: "hacked" })).status, 403);
  assert.equal((await beto.post(topic + "/lock", { on: 1 })).status, 403);
  await admin.post(topic + "/lock", { on: 1 });
  assert.equal((await beto.post(topic, { body: "late" })).status, 422);

  const secret = (await admin.post("/forum/c/2/new", { title: "Budget", body: "classified" })).location;
  assert.equal((await ana.get(secret)).status, 403);
  assert.equal((await ana.post("/forum/c/2/new", { title: "x", body: "x" })).status, 403);
  assert.ok(!(await ana.get("/search?q=classified")).text.includes("Budget"));
  assert.ok(!(await ana.get("/forum")).text.includes("Budget"));
  await admin.post(`/admin/users/${caio.id}/roles`, { role: "editor" });
  assert.equal((await caio.get(secret)).status, 200);

  await caio.post("/forum/p/2/report", { reason: "Spam" });
  assert.match((await admin.get("/admin/forum/reports")).text, /Spam/);
  await admin.post("/forum/p/2/delete");
  assert.match((await ana.get(topic)).text, /This message was removed/);
});

test("polls: one vote each, results after voting", async () => {
  const poll = (await admin.post("/polls/new", { question: "When?", options: "Mon\nTue", results: "voted", members_only: 1 })).location;
  assert.ok(!(await ana.get(poll)).text.includes("<meter"));
  const { results } = await site.db.prepare("SELECT id FROM poll_options ORDER BY id").all();
  await ana.post(poll, { option: results[0].id });
  await ana.post(poll, { option: results[1].id });
  assert.equal((await ana.post(poll, { option: results.map((o) => o.id) })).status, 422);
  assert.match((await ana.get(poll)).text, /1 person voted/);
  assert.equal((await site.visitor().get(poll)).status, 303);
});

test("pages keep earlier versions and their address", async () => {
  assert.equal((await admin.post("/admin/pages/new", { title: "Sobre nós", body: "one", published: 1, in_menu: 1 })).location, "/pages/sobre-nos");
  assert.equal((await admin.post("/admin/pages/1", { title: "Quem somos", body: "two", published: 1, in_menu: 1 })).location, "/pages/sobre-nos");
  assert.match((await admin.get("/admin/pages/1?version=1")).text, />\n?one<\/textarea>/);
  assert.match((await ana.get("/")).text, /href="\/pages\/sobre-nos"/);
});

test("news: drafts stay hidden, members are told, comments", async () => {
  const draft = (await admin.post("/news/new", { title: "Soon", body: "x" })).location;
  assert.equal((await ana.get(draft)).status, 404);
  const post = (await admin.post("/news/new", { title: "New", body: "Hi", published: 1, notify: 1 })).location;
  assert.equal(post, "/news/new-2", "does not collide with the form's address");
  assert.match((await ana.get("/notifications")).text, /News: New/);
  await ana.post(post + "/comments", { body: "Great" });
  await beto.post(post + "/comments/1/delete");
  assert.match((await beto.get(post)).text, /Great/, "others cannot delete it");
  assert.match((await site.visitor().get("/news/feed.xml")).text, /<title>New<\/title>/);
});

test("library files follow the visibility of the document", async () => {
  const { url } = JSON.parse((await admin.request("/files", { method: "POST", body: "minutes", headers: { "content-type": "application/pdf", "x-file-name": "ata.pdf" } })).text);
  await admin.post("/library/new", { title: "Ata", file: url, members_only: 1 });
  assert.equal((await site.visitor().get(url)).status, 303);
  assert.equal((await ana.get(url)).text, "minutes");
  await admin.post("/library/1/delete");
  assert.equal((await ana.get(url)).status, 404);
});

test("contact messages reach the inbox, and robots do not", async () => {
  await site.visitor().post("/contact", { name: "Zoe", email: "zoe@example.com", body: "Hello there" });
  await site.visitor().post("/contact", { name: "Bot", email: "bot@example.com", body: "Buy", website: "x" });
  const { text } = await admin.get("/admin/contact");
  assert.ok(text.includes("Hello there") && !text.includes("Buy"));
  assert.equal((await ana.get("/admin/contact")).status, 403);
});

test("org chart: the tree, moving, deleting and who may see it", async () => {
  const add = async (title, fields = {}) => {
    const res = await admin.post("/orgchart/new", { title, ...fields });
    assert.equal(res.status, 303, res.text);
    return (await site.db.prepare("SELECT id FROM orgchart_positions WHERE title = ?").bind(title).first()).id;
  };
  const above = async (id) => (await site.db.prepare("SELECT parent_id FROM orgchart_positions WHERE id = ?").bind(id).first())?.parent_id;
  const president = await add("President", { people: "Dora <b>\r\n\r\n  Elias " });
  const treasurer = await add("Treasurer", { parent: president });
  const clerk = await add("Clerk", { parent: treasurer, people: "Fred" });
  const secretary = await add("Secretary", { parent: president, people: "Gina" });

  const visitor = site.visitor();
  const { text } = await visitor.get("/orgchart");
  assert.match(text, /President<\/strong><span>Dora &lt;b&gt;<\/span><span>Elias<\/span>/);
  assert.match(text, /Treasurer<\/strong><span class=.meta.>Vacant/);
  assert.match(text, /Clerk[\s\S]*<\/ul>[\s\S]*Secretary/, "the branch closes before the next one");
  assert.ok(!text.includes("/edit"));
  assert.match((await visitor.get("/search?q=gina")).text, new RegExp(`/orgchart#p-${secretary}`));

  const form = (await admin.get(`/orgchart/${treasurer}/edit`)).text;
  assert.ok(form.includes("— Secretary") && !form.includes("— Clerk"), "offers only places that make sense");
  for (const parent of [treasurer, clerk, 999]) {
    assert.equal((await admin.post(`/orgchart/${treasurer}/edit`, { title: "Treasurer", parent })).status, 422);
  }
  assert.equal(await above(treasurer), president);
  await admin.post(`/orgchart/${secretary}/edit`, { title: "Secretary", people: "Gina", parent: president, position: 0 });
  assert.match((await visitor.get("/orgchart")).text, /Secretary[\s\S]*Treasurer/);

  for (const path of ["/orgchart/new", `/orgchart/${clerk}/edit`, `/orgchart/${clerk}/delete`]) {
    assert.equal((await ana.post(path, { title: "Mine" })).status, 403, path);
  }
  await admin.post(`/orgchart/${treasurer}/delete`);
  assert.equal(await above(clerk), president, "those below move up");
  await admin.post(`/orgchart/${president}/delete`);
  assert.equal(await above(clerk), null);
  assert.equal((await admin.post(`/orgchart/${president}/delete`)).status, 404);

  await site.db.prepare("DELETE FROM role_permissions WHERE role_id = 'guest' AND permission = 'orgchart.view'").run();
  assert.equal((await visitor.get("/orgchart")).status, 303, "visitors must log in");
  assert.ok(!(await visitor.get("/search?q=gina")).text.includes("Secretary"));
  assert.ok(!(await visitor.get("/")).text.includes("/orgchart"));
  assert.equal((await ana.get("/orgchart")).status, 200);
});

test("dates, numbers and spreadsheets follow the language of the site", async () => {
  const event = await newEvent({ starts_at: "2030-05-01T19:30", capacity: 1500 });
  await ana.post(event + "/rsvp", { answer: "going", party: 1, note: "a;b" });
  const poll = await admin.get("/polls/new");
  assert.match(poll.text, /data-moment[^>]*mm\/dd\/yyyy/);
  assert.match((await ana.get(event)).text, /1,499 seats left/);
  assert.match((await admin.get(event + "/attendees.csv")).text, /Name,Email,/);
  await site.db.prepare("INSERT INTO settings (key, value) VALUES ('site.locale', 'pt-BR') ON CONFLICT (key) DO UPDATE SET value = excluded.value").run();
  try {
    assert.match((await admin.get("/polls/new")).text, /<html lang="pt-BR"[^>]*>[^]*data-moment[^>]*dd\/mm\/aaaa/);
    const page = (await ana.get(event)).text;
    assert.match(page, /quarta-feira, 1 de maio de 2030, 19:30/);
    assert.match(page, /1\.499 vagas/);
    assert.match((await admin.get(event + "/attendees.csv")).text, /Nome;Email;[^]*;"a;b";/);
  } finally {
    await site.db.prepare("UPDATE settings SET value = 'en' WHERE key = 'site.locale'").run();
  }
});
