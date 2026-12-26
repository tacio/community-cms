import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { addMember, password, startSite } from "./site.js";

let site, admin;
const sent = [];
before(async () => {
  site = await startSite({ RESEND_API_KEY: "key", EMAIL_FROM: "Site <site@example.com>" }, async (request) => {
    assert.equal(request.url, "https://api.resend.com/emails/batch");
    sent.push(...(await request.json()));
    return Response.json({ data: [] });
  });
  admin = site.visitor();
  await admin.setup();
});
after(() => site.stop());

const mailTo = async (address) => {
  for (let i = 0; i < 40; i++) {
    const at = sent.findIndex((m) => m.to[0] === address);
    if (at >= 0) return sent.splice(at, 1)[0];
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail(`No email to ${address}`);
};
const linkIn = (mail) => /https:\/\/site\.test(\/\S+)/.exec(mail.text)[1];

test("open registration asks to confirm the email", async () => {
  await admin.post("/admin/settings", { "site.name": "Test", "site.color": "#336699", "site.locale": "en", "site.tz": "UTC", "site.url": "https://site.test", "site.registration": "open" });
  const v = site.visitor();
  await v.post("/register", { name: "Nina", email: "nina@example.com", ...password("nina") });
  assert.equal((await v.login("nina@example.com", "nina")).status, 422);
  const link = linkIn(await mailTo("nina@example.com"));
  assert.equal((await v.get(link)).status, 200);
  assert.equal((await v.post(link)).status, 303);
  assert.equal((await v.get("/account")).status, 200);
});

test("forgotten password", async () => {
  const v = site.visitor();
  await v.post("/forgot", { email: "nina@example.com" });
  await v.post("/forgot", { email: "stranger@example.com" });
  const link = linkIn(await mailTo("nina@example.com"));
  await v.post(link, password("better"));
  assert.equal((await v.login("nina@example.com", "better")).status, 303);
  assert.equal(sent.length, 0, "nothing goes to addresses without an account");
});

test("guests get their link by email, and people can turn emails off", async () => {
  const event = (await admin.post("/events/new", { title: "Fair", starts_at: "2031-01-01T10:00", rsvp: "anyone", capacity: 1, max_party: 1, status: "published" })).location;
  await site.visitor().post(event + "/guest", { name: "Gil", email: "gil@example.com", answer: "going" });
  const link = linkIn(await mailTo("gil@example.com"));
  const quiet = await addMember(site, admin, "Quiet");
  await quiet.post("/account", { name: "Quiet" });
  await quiet.post(event + "/rsvp", { answer: "going" });
  await site.visitor().post(link, { answer: "declined" });
  assert.match((await quiet.get("/notifications")).text, /You have a seat/);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(sent.length, 0);
});
