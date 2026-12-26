import {
  Action, Badge, DAY, Denied, Editor, Empty, Field, HOUR, Heading, Honeypot, PAGE_SIZE, Pager, Person, Prose, Select, UserError, When,
  audit, canEmail, clientIp, definePlugin, excerpt, flash, found, limited, must, mustLogin, notify, page, pageNumber, paged, randomToken, readForm,
  sendMail, sha256, time, toCsv, type C, type Ctx, type Form,
} from "../../plugin-api.ts";
import { calendar } from "./ics.ts";
import { locales } from "./locales.ts";
import { SELECT_EVENT, change, closesAt, isOpen, promote, respond, type Answer, type Event, type Rsvp } from "./rsvp.ts";

const answers = { going: "Going", maybe: "Maybe", declined: "Not going", waitlist: "On the waitlist" } as const;
const tones = { going: "good", maybe: undefined, declined: undefined, waitlist: "warn" } as const;
/** ?1 is the current time, ?2 is 1 for members. */
const VISIBLE = "e.status != 'draft' AND e.members_only <= ?2";
const UPCOMING = `${VISIBLE} AND COALESCE(e.ends_at, e.starts_at + 10800000) >= ?1`;
const sees = (ctx: Ctx) => [Date.now(), ctx.user ? 1 : 0] as const;

const DateBlock = ({ ctx, at }: { ctx: Ctx; at: number }) => (
  <div class="date-block" aria-hidden="true"><span>{time.month(ctx, at)}</span><strong>{time.day(ctx, at)}</strong></div>
);

const span = (ctx: Ctx, e: Event) => {
  if (!e.ends_at) return `${time.longDate(ctx, e.starts_at)}, ${time.time(ctx, e.starts_at)}`;
  const sameDay = time.date(ctx, e.starts_at) === time.date(ctx, e.ends_at);
  return sameDay
    ? `${time.longDate(ctx, e.starts_at)}, ${time.time(ctx, e.starts_at)} – ${time.time(ctx, e.ends_at)}`
    : `${time.dateTime(ctx, e.starts_at)} – ${time.dateTime(ctx, e.ends_at)}`;
};

const EventRow = ({ ctx, event: e }: { ctx: Ctx; event: Event & { mine?: Rsvp["status"] | null } }) => (
  <li class="event">
    <DateBlock ctx={ctx} at={e.starts_at} />
    <div>
      <h3><a href={`/events/${e.id}`}>{e.title}</a></h3>
      <p class="meta"><When ctx={ctx} at={e.starts_at} />{e.location && ` · ${e.location}`}</p>
      <p class="badges">
        {e.status === "draft" && <Badge tone="warn">{ctx.t("Draft")}</Badge>}
        {e.status === "cancelled" && <Badge tone="bad">{ctx.t("Cancelled")}</Badge>}
        {e.mine && <Badge tone={tones[e.mine]}>{ctx.t(answers[e.mine])}</Badge>}
        {isOpen(e) && e.capacity !== null && e.seats_taken >= e.capacity && <Badge tone="warn">{ctx.t("Full")}</Badge>}
      </p>
    </div>
  </li>
);

const RsvpFields = ({ ctx, event, current }: { ctx: Ctx; event: Event; current?: Rsvp | null }) => (
  <>
    <fieldset class="choices">
      <legend>{ctx.t("Will you come?")}</legend>
      {(["going", "maybe", "declined"] as const).map((a) => (
        <label><input type="radio" name="answer" value={a} required checked={current?.status === a || (a === "going" && current?.status === "waitlist")} /><span>{ctx.t(answers[a])}</span></label>
      ))}
    </fieldset>
    {event.max_party > 1 && (
      <Select label={ctx.t("How many people, including you?")} name="party" value={current?.party ?? 1}
        options={Array.from({ length: event.max_party }, (_, i): [number, string] => [i + 1, String(i + 1)])} />
    )}
    <Field label={ctx.t("Note for the organizers")} name="note" value={current?.note} help={ctx.t("Optional. For example, dietary needs or accessibility.")} />
  </>
);

function readRsvp(f: Form, event: Event): [Answer, number, string] {
  const answer = f.str("answer");
  if (answer !== "going" && answer !== "maybe" && answer !== "declined") throw new UserError("Choose an answer.");
  return [answer, f.int("party", { min: 1, max: event.max_party }) ?? 1, f.str("note")];
}

const confirmation = (ctx: Ctx, status: Rsvp["status"]) => ctx.t({
  going: "You are confirmed. See you there!",
  maybe: "Noted as maybe. Come back to confirm when you know.",
  declined: "Thanks for letting us know.",
  waitlist: "The event is full, so you are on the waitlist. You get a seat automatically if one opens.",
}[status]);

const form = (c: C, e?: Event) => {
  const ctx = c.var.ctx;
  const local = (ms: number | null | undefined) => (ms ? time.toLocal(ctx.tz, ms) : undefined);
  return (
    <form method="post" class="stack">
      <Field label={ctx.t("Title")} name="title" value={e?.title} required />
      <div class="pair">
        <Field label={ctx.t("Starts")} name="starts_at" type="datetime-local" value={local(e?.starts_at)} required help={ctx.tz} />
        <Field label={ctx.t("Ends")} name="ends_at" type="datetime-local" value={local(e?.ends_at)} help={ctx.t("Optional")} />
      </div>
      <Field label={ctx.t("Place or link")} name="location" value={e?.location} />
      <Editor ctx={ctx} label={ctx.t("Description")} name="body" value={e?.body} />
      <Select label={ctx.t("Who can see it")} name="members_only" value={e?.members_only ?? 0} options={[[0, ctx.t("Everyone")], [1, ctx.t("Members")]]} />
      <Select label={ctx.t("Who can respond")} name="rsvp" value={e?.rsvp ?? "members"}
        options={[["members", ctx.t("Members")], ["anyone", ctx.t("Anyone, with name and email")], ["off", ctx.t("No responses needed")]]} />
      <div class="pair">
        <Field label={ctx.t("Seats")} name="capacity" type="number" min={1} value={e?.capacity} help={ctx.t("Empty means no limit. After that, people join a waitlist.")} />
        <Field label={ctx.t("Largest group per response")} name="max_party" type="number" min={1} max={20} value={e?.max_party ?? 1} />
      </div>
      <Field label={ctx.t("Respond until")} name="deadline" type="datetime-local" value={local(e?.deadline)} help={ctx.t("Empty means until it starts.")} />
      <Select label={ctx.t("Status")} name="status" value={e?.status ?? "published"}
        options={[["published", ctx.t("Published")], ["draft", ctx.t("Draft")], ...(e ? [["cancelled", ctx.t("Cancelled")] as [string, string]] : [])]} />
      <button>{ctx.t("Save")}</button>
    </form>
  );
};

async function save(c: C, old?: Event): Promise<number> {
  const ctx = c.var.ctx, f = await readForm(c);
  const when = (name: string) => {
    const raw = f.str(name);
    const ms = time.fromLocal(ctx.tz, raw);
    if (raw && ms === null) throw new UserError("One of the dates is not valid.");
    return ms;
  };
  const title = f.str("title", { required: true }), starts = when("starts_at"), ends = when("ends_at");
  if (starts === null) throw new UserError("Please fill in all the required fields.");
  if (ends !== null && ends <= starts) throw new UserError("The event must end after it starts.");
  const status = f.oneOf("status", ["published", "draft", "cancelled"]);
  const values = [
    title, f.text("body"), f.str("location", { max: 300 }), starts, ends, f.int("capacity", { min: 1 }), f.int("max_party", { min: 1, max: 20 }) ?? 1,
    when("deadline"), f.oneOf("rsvp", ["members", "anyone", "off"]), Number(f.bool("members_only")), status,
  ];
  let id = old?.id;
  if (old) {
    await ctx.db.prepare(
      `UPDATE events SET title = ?, body = ?, location = ?, starts_at = ?, ends_at = ?, capacity = ?, max_party = ?, deadline = ?, rsvp = ?,
       members_only = ?, status = ?, reminded = CASE WHEN starts_at = ? THEN reminded ELSE 0 END WHERE id = ?`,
    ).bind(...values, starts, old.id).run();
  } else {
    id = (await ctx.db.prepare(
      `INSERT INTO events (title, body, location, starts_at, ends_at, capacity, max_party, deadline, rsvp, members_only, status, user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(...values, ctx.user!.id).first<{ id: number }>())!.id;
  }
  await audit(ctx, "event.save", title);
  if (old?.status === "published") {
    if (status === "cancelled") await tellAttendees(ctx, old.id, title, "“{title}” was cancelled");
    else if (status === "published" && (old.starts_at !== starts || old.location !== values[2])) await tellAttendees(ctx, old.id, title, "The time or place of “{title}” changed");
  }
  await promote(ctx, id!);
  return id!;
}

async function tellAttendees(ctx: Ctx, id: number, title: string, text: string): Promise<void> {
  const { results } = await ctx.db.prepare("SELECT user_id, email FROM rsvps WHERE event_id = ? AND status != 'declined'").bind(id).all<Rsvp>();
  await notify(ctx, results.flatMap((r) => r.user_id ?? []), { text, vars: { title }, url: `/events/${id}`, email: true });
  await sendMail(ctx, results.filter((r) => r.email).map((r) => ({
    to: r.email!, subject: ctx.t(text, { title }), text: `${ctx.t(text, { title })}\n\n${ctx.origin}/events/${id}`,
  })));
}

async function load(c: C): Promise<Event> {
  const ctx = c.var.ctx;
  const e = found(await ctx.db.prepare(`${SELECT_EVENT} WHERE e.id = ?`).bind(c.req.param("id")).first<Event>());
  if (!ctx.can("events.manage")) {
    if (e.status === "draft") found(null);
    if (e.members_only && !ctx.user) throw new Denied("login");
  }
  return e;
}

async function attendees(ctx: Ctx, id: number) {
  const { results } = await ctx.db.prepare(
    `SELECT r.*, COALESCE(u.name, r.name) AS name, COALESCE(u.email, r.email) AS email FROM rsvps r LEFT JOIN users u ON u.id = r.user_id
     WHERE r.event_id = ? ORDER BY instr('going,waitlist,maybe,declined', r.status), CASE r.status WHEN 'waitlist' THEN r.queued_at END, name COLLATE NOCASE LIMIT 2000`,
  ).bind(id).all<Rsvp>();
  return results;
}

export default definePlugin({
  id: "events",
  name: "Events",
  description: "Calendar, attendance confirmation with seats and waitlist, check-in and reminders.",
  permissions: [
    { key: "events.manage", label: "Create events and see who responded", roles: ["editor"] },
    { key: "events.respond", label: "Respond to events", roles: ["member"] },
    { key: "events.checkin", label: "Check people in at events", roles: ["editor", "moderator"] },
  ],
  settings: [
    { key: "show_attendees", label: "Members can see who is going", type: "bool", default: true },
    { key: "reminders", label: "Remind people the day before", type: "bool", default: true },
  ],
  migrations: [{
    id: "001",
    sql: [
      `CREATE TABLE events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, body TEXT NOT NULL, location TEXT NOT NULL,
        starts_at INTEGER NOT NULL, ends_at INTEGER, capacity INTEGER, max_party INTEGER NOT NULL, deadline INTEGER,
        rsvp TEXT NOT NULL, members_only INTEGER NOT NULL, status TEXT NOT NULL, user_id INTEGER, reminded INTEGER NOT NULL DEFAULT 0
      )`,
      `CREATE INDEX events_start ON events(starts_at)`,
      `CREATE TABLE rsvps (
        id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        user_id INTEGER, name TEXT NOT NULL, email TEXT, token_hash TEXT UNIQUE,
        status TEXT NOT NULL, party INTEGER NOT NULL, note TEXT NOT NULL,
        checked_in_at INTEGER, created_at INTEGER NOT NULL, queued_at INTEGER NOT NULL,
        UNIQUE (event_id, user_id), UNIQUE (event_id, email)
      )`,
      `CREATE INDEX rsvps_user ON rsvps(user_id)`,
    ],
  }],
  nav: [{ href: "/events", label: "Events" }],
  locales,

  routes(app) {
    app.get("/", async (c) => {
      const ctx = c.var.ctx, past = c.req.query("past") === "1", n = pageNumber(c), manager = ctx.can("events.manage");
      const { results } = await ctx.db.prepare(
        `SELECT x.*, (SELECT status FROM rsvps WHERE event_id = x.id AND user_id = ?5) AS mine FROM (${SELECT_EVENT}
         WHERE (${past ? `${VISIBLE} AND NOT (${UPCOMING})` : UPCOMING}) OR (?6 AND e.status = 'draft' AND ${past ? 0 : 1})
         ORDER BY e.starts_at ${past ? "DESC" : ""} LIMIT ?3 OFFSET ?4) x`,
      ).bind(...sees(ctx), PAGE_SIZE + 1, (n - 1) * PAGE_SIZE, ctx.user?.id ?? 0, manager ? 1 : 0).all<Event>();
      const { rows, more } = paged(results);
      return page(c, { title: ctx.t("Events") }, (
        <div class="narrow">
          <Heading title={past ? ctx.t("Past events") : ctx.t("Events")}>{manager && <a class="button" href="/events/new">{ctx.t("New event")}</a>}</Heading>
          {!rows.length && <Empty>{past ? ctx.t("No past events.") : ctx.t("No upcoming events.")}</Empty>}
          <ul class="events">{rows.map((e) => <EventRow ctx={ctx} event={e} />)}</ul>
          <Pager ctx={ctx} page={n} more={more} query={past ? "past=1&" : ""} />
          <p class="after-form">
            {past ? <a href="/events">{ctx.t("Upcoming events")}</a> : <a href="/events?past=1">{ctx.t("Past events")}</a>}
            <a href="/events/calendar.ics">{ctx.t("Add to your calendar")}</a>
          </p>
        </div>
      ));
    });

    const ics = (c: C, events: Event[]) => c.body(calendar(c.var.ctx, events), 200, { "content-type": "text/calendar; charset=utf-8" });
    app.get("/calendar.ics", async (c) => {
      const { results } = await c.var.ctx.db.prepare(`${SELECT_EVENT} WHERE ${VISIBLE} AND e.starts_at > ?1 ORDER BY e.starts_at LIMIT 200`)
        .bind(Date.now() - 90 * DAY, 0).all<Event>();
      return ics(c, results);
    });
    app.get("/:id{[0-9]+}/event.ics", async (c) => ics(c, [await load(c)]));

    app.get("/new", (c) => {
      const ctx = c.var.ctx;
      must(ctx, "events.manage");
      return page(c, { title: ctx.t("New event") }, <div class="narrow"><Heading title={ctx.t("New event")} />{form(c)}</div>);
    });
    app.post("/new", async (c) => {
      must(c.var.ctx, "events.manage");
      return c.redirect(`/events/${await save(c)}`, 303);
    });

    app.get("/:id{[0-9]+}", async (c) => {
      const ctx = c.var.ctx, e = await load(c);
      const mine = ctx.user && await ctx.db.prepare("SELECT * FROM rsvps WHERE event_id = ? AND user_id = ?").bind(e.id, ctx.user.id).first<Rsvp>();
      const people = ctx.user && ctx.setting<boolean>("events.show_attendees") ? (await ctx.db.prepare(
        "SELECT COALESCE(u.name, r.name) AS name, r.party FROM rsvps r LEFT JOIN users u ON u.id = r.user_id WHERE r.event_id = ? AND r.status = 'going' ORDER BY r.id LIMIT 200",
      ).bind(e.id).all<{ name: string; party: number }>()).results : [];
      const open = isOpen(e), left = e.capacity === null ? null : Math.max(0, e.capacity - e.seats_taken);
      const canRespond = ctx.user && (ctx.can("events.respond") || e.rsvp === "anyone");
      return page(c, { title: e.title }, (
        <>
          <div class="event-head">
            <DateBlock ctx={ctx} at={e.starts_at} />
            <div>
              <h1>{e.title}</h1>
              <p class="sub">{span(ctx, e)}</p>
              {e.location && <p class="sub">{/^https?:\/\//.test(e.location) ? <a href={e.location} rel="noopener">{e.location}</a> : e.location}</p>}
              {e.status === "draft" && <Badge tone="warn">{ctx.t("Draft")}</Badge>}
              {e.status === "cancelled" && <Badge tone="bad">{ctx.t("Cancelled")}</Badge>}
            </div>
            <div class="actions">
              {ctx.can("events.manage") && <a class="button secondary" href={`/events/${e.id}/edit`}>{ctx.t("Edit")}</a>}
              {(ctx.can("events.manage") || ctx.can("events.checkin")) && <a class="button secondary" href={`/events/${e.id}/attendees`}>{ctx.t("Responses")}</a>}
            </div>
          </div>
          <div class="columns">
            <div class="col">
              {e.body && <Prose text={e.body} />}
              {people.length > 0 && (
                <section><h2>{ctx.t("Who is going")}</h2>
                  <ul class="people">{people.map((p) => <li><Person ctx={ctx} name={p.name} />{p.party > 1 && ` +${p.party - 1}`}</li>)}</ul></section>
              )}
            </div>
            <aside class="col">
              {e.rsvp !== "off" && e.status !== "cancelled" && (
                <section class="panel" id="rsvp">
                  <h2>{ctx.t("Confirm your attendance")}</h2>
                  <p class="meta">
                    {ctx.tn("{n} person confirmed", "{n} people confirmed", e.seats_taken)}
                    {left !== null && <> · {left ? ctx.tn("{n} seat left", "{n} seats left", left) : ctx.t("Full, with a waitlist")}</>}
                  </p>
                  {mine && <p><Badge tone={tones[mine.status]}>{ctx.t(answers[mine.status])}</Badge></p>}
                  {!open ? <p>{ctx.t("Responses are closed.")}</p> : canRespond ? (
                    <form method="post" action={`/events/${e.id}/rsvp`} class="stack"><RsvpFields ctx={ctx} event={e} current={mine} /><button>{mine ? ctx.t("Update response") : ctx.t("Send response")}</button></form>
                  ) : e.rsvp === "anyone" && !ctx.user ? (
                    <form method="post" action={`/events/${e.id}/guest`} class="stack">
                      <Field label={ctx.t("Your name")} name="name" required maxlength={80} autocomplete="name" />
                      <Field label={ctx.t("Email")} name="email" type="email" required autocomplete="email" />
                      <RsvpFields ctx={ctx} event={e} /><Honeypot />
                      <button>{ctx.t("Send response")}</button>
                      <p class="help"><a href={`/login?next=/events/${e.id}`}>{ctx.t("Have an account? Log in to respond faster.")}</a></p>
                    </form>
                  ) : !ctx.user ? <a class="button" href={`/login?next=/events/${e.id}`}>{ctx.t("Log in to respond")}</a>
                    : <p>{ctx.t("Your account cannot respond to events.")}</p>}
                  {open && e.deadline && <p class="help">{ctx.t("Respond until {date}.", { date: time.dateTime(ctx, closesAt(e)) })}</p>}
                </section>
              )}
              <p><a href={`/events/${e.id}/event.ics`}>{ctx.t("Add to your calendar")}</a></p>
            </aside>
          </div>
        </>
      ));
    });

    app.post("/:id{[0-9]+}/rsvp", async (c) => {
      const ctx = c.var.ctx, user = mustLogin(ctx), e = await load(c);
      if (e.rsvp !== "anyone") must(ctx, "events.respond");
      if (!isOpen(e)) throw new UserError("Responses are closed.");
      const status = await respond(ctx, e, { userId: user.id }, ...readRsvp(await readForm(c), e));
      flash(c, confirmation(ctx, status));
      return c.redirect(`/events/${e.id}`, 303);
    });

    // ----- Responses from people without an account -----

    app.post("/:id{[0-9]+}/guest", async (c) => {
      const ctx = c.var.ctx, e = await load(c);
      if (e.rsvp !== "anyone" || !isOpen(e)) throw new UserError("Responses are closed.");
      const f = await readForm(c);
      if (f.str("website")) return c.redirect(`/events/${e.id}`, 303);
      if (await limited(ctx, `guest-rsvp:${clientIp(c)}`, 20, HOUR)) throw new UserError("Too many attempts. Wait a few minutes and try again.");
      const token = randomToken(16), email = f.email();
      const status = await respond(ctx, e, { name: f.str("name", { required: true, max: 80 }), email, token }, ...readRsvp(f, e));
      const link = `${ctx.origin}/events/response/${token}`;
      ctx.waitUntil(sendMail(ctx, [{
        to: email, subject: `${ctx.t(answers[status])}: ${e.title}`,
        text: `${confirmation(ctx, status)}\n\n${e.title}\n${span(ctx, e)}\n${e.location}\n\n${ctx.t("To change or cancel your response:")}\n${link}`,
      }]));
      flash(c, confirmation(ctx, status));
      return c.redirect(`/events/response/${token}`, 303);
    });

    const byToken = async (c: C): Promise<[Rsvp, Event]> => {
      const db = c.var.ctx.db;
      const r = found(await db.prepare("SELECT * FROM rsvps WHERE token_hash = ?").bind(await sha256(c.req.param("token") ?? "")).first<Rsvp>());
      return [r, found(await db.prepare(`${SELECT_EVENT} WHERE e.id = ?`).bind(r.event_id).first<Event>())];
    };
    app.get("/response/:token", async (c) => {
      const ctx = c.var.ctx, [r, e] = await byToken(c);
      return page(c, { title: e.title }, (
        <div class="narrow">
          <Heading title={e.title} sub={span(ctx, e)} />
          <p>{r.name} <Badge tone={tones[r.status]}>{ctx.t(answers[r.status])}</Badge> {e.status === "cancelled" && <Badge tone="bad">{ctx.t("Cancelled")}</Badge>}</p>
          <p>{canEmail(ctx) ? ctx.t("We also sent this link to your email. Use it to change or cancel your response.") : ctx.t("Save this link. It is how you change or cancel your response.")}</p>
          <div class="copy"><input readonly value={`${ctx.origin}${ctx.path}`} aria-label={ctx.t("Link")} /><button type="button" data-copy data-done={ctx.t("Copied")}>{ctx.t("Copy")}</button></div>
          {isOpen(e) ? <form method="post" class="stack panel"><RsvpFields ctx={ctx} event={e} current={r} /><button>{ctx.t("Update response")}</button></form> : <p>{ctx.t("Responses are closed.")}</p>}
          <p><a href={`/events/${e.id}`}>{ctx.t("See the event")}</a></p>
        </div>
      ));
    });
    app.post("/response/:token", async (c) => {
      const ctx = c.var.ctx, [r, e] = await byToken(c);
      if (!isOpen(e)) throw new UserError("Responses are closed.");
      flash(c, confirmation(ctx, await change(ctx, e, r.id, ...readRsvp(await readForm(c), e))));
      return c.redirect(ctx.path, 303);
    });

    // ----- For organizers -----

    const mustSeeResponses = (ctx: Ctx) => { if (!ctx.can("events.manage")) must(ctx, "events.checkin"); };

    app.get("/:id{[0-9]+}/attendees", async (c) => {
      const ctx = c.var.ctx;
      mustSeeResponses(ctx);
      const e = await load(c), rows = await attendees(ctx, e.id);
      const arrived = rows.filter((r) => r.checked_in_at).reduce((n, r) => n + r.party, 0);
      return page(c, { title: ctx.t("Responses") }, (
        <>
          <Heading title={ctx.t("Responses")} sub={<><a href={`/events/${e.id}`}>{e.title}</a> · {ctx.t("{going} confirmed, {arrived} arrived", { going: e.seats_taken, arrived })}</>}>
            {ctx.can("events.manage") && <a class="button secondary" href={`/events/${e.id}/attendees.csv`}>{ctx.t("Download spreadsheet")}</a>}
          </Heading>
          {!rows.length ? <Empty>{ctx.t("Nobody responded yet.")}</Empty> : (
            <div class="table"><table>
              <thead><tr><th>{ctx.t("Name")}</th><th>{ctx.t("Response")}</th><th>{ctx.t("People")}</th><th>{ctx.t("Note")}</th><th>{ctx.t("Check-in")}</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr>
                  <td><Person ctx={ctx} name={r.name} />{!r.user_id && <span class="meta"> ({ctx.t("no account")})</span>}{ctx.can("events.manage") && <><br /><span class="meta">{r.email}</span></>}</td>
                  <td><Badge tone={tones[r.status]}>{ctx.t(answers[r.status])}</Badge></td>
                  <td>{r.party}</td><td>{r.note}</td>
                  <td>{r.checked_in_at && <><When ctx={ctx} at={r.checked_in_at} /> </>}
                    {ctx.can("events.checkin") && <Action action={`/events/${e.id}/checkin/${r.id}`} name="on" value={r.checked_in_at ? "0" : "1"} label={r.checked_in_at ? ctx.t("Undo") : ctx.t("Arrived")} kind={r.checked_in_at ? "link" : "secondary"} />}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </>
      ));
    });

    app.get("/:id{[0-9]+}/attendees.csv", async (c) => {
      const ctx = c.var.ctx;
      must(ctx, "events.manage");
      const e = await load(c);
      const at = (ms: number | null) => (ms ? time.toLocal(ctx.tz, ms).replace("T", " ") : "");
      const csv = toCsv([
        ["Name", "Email", "Response", "People", "Note", "Check-in"].map((h) => ctx.t(h)),
        ...(await attendees(ctx, e.id)).map((r) => [r.name, r.email, ctx.t(answers[r.status]), r.party, r.note, at(r.checked_in_at)]),
      ]);
      return c.body(csv, 200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="event-${e.id}.csv"` });
    });

    app.post("/:id{[0-9]+}/checkin/:rsvp{[0-9]+}", async (c) => {
      const ctx = c.var.ctx;
      must(ctx, "events.checkin");
      await ctx.db.prepare("UPDATE rsvps SET checked_in_at = ? WHERE id = ? AND event_id = ?")
        .bind((await readForm(c)).bool("on") ? Date.now() : null, c.req.param("rsvp"), c.req.param("id")).run();
      return c.redirect(`/events/${c.req.param("id")}/attendees`, 303);
    });

    app.get("/:id{[0-9]+}/edit", async (c) => {
      const ctx = c.var.ctx;
      must(ctx, "events.manage");
      const e = await load(c);
      return page(c, { title: e.title }, (
        <div class="narrow">
          <Heading title={ctx.t("Edit")}><Action action={`/events/${e.id}/delete`} label={ctx.t("Delete")} kind="danger" confirm={ctx.t("Delete this event and all its responses? To tell people it is off, cancel it instead.")} /></Heading>
          {form(c, e)}
        </div>
      ));
    });
    app.post("/:id{[0-9]+}/edit", async (c) => {
      must(c.var.ctx, "events.manage");
      const id = await save(c, await load(c));
      flash(c, c.var.ctx.t("Saved."));
      return c.redirect(`/events/${id}`, 303);
    });
    app.post("/:id{[0-9]+}/delete", async (c) => {
      const ctx = c.var.ctx;
      must(ctx, "events.manage");
      const e = await load(c);
      await ctx.db.prepare("DELETE FROM events WHERE id = ?").bind(e.id).run();
      await audit(ctx, "event.delete", e.title);
      return c.redirect("/events", 303);
    });
  },

  home: {
    column: "side",
    async render(ctx) {
      const { results } = await ctx.db.prepare(`${SELECT_EVENT} WHERE ${UPCOMING} ORDER BY e.starts_at LIMIT 5`).bind(...sees(ctx)).all<Event>();
      if (!results.length) return null;
      return <section class="block"><h2><a href="/events">{ctx.t("Upcoming events")}</a></h2><ul class="events">{results.map((e) => <EventRow ctx={ctx} event={e} />)}</ul></section>;
    },
  },

  async search(ctx, q) {
    const { results } = await ctx.db.prepare(
      `${SELECT_EVENT} WHERE ${VISIBLE} AND ?1 AND (instr(lower(e.title), lower(?3)) OR instr(lower(e.body), lower(?3)) OR instr(lower(e.location), lower(?3))) ORDER BY e.starts_at DESC LIMIT 10`,
    ).bind(...sees(ctx), q).all<Event>();
    return results.map((e) => ({ title: e.title, url: `/events/${e.id}`, kind: "Event", excerpt: `${time.dateTime(ctx, e.starts_at)}. ${excerpt(e.body)}` }));
  },

  async scheduled(ctx) {
    const now = Date.now();
    const { results: waiting } = await ctx.db.prepare(
      "SELECT DISTINCT e.id FROM events e JOIN rsvps r ON r.event_id = e.id AND r.status = 'waitlist' WHERE e.status = 'published' AND e.starts_at > ? LIMIT 20",
    ).bind(now).all<{ id: number }>();
    for (const e of waiting) await promote(ctx, e.id);

    if (!ctx.setting<boolean>("events.reminders")) return;
    // Marks first and sends after: a failed reminder is better than one every hour.
    const { results: soon } = await ctx.db.prepare(
      "UPDATE events SET reminded = 1 WHERE reminded = 0 AND status = 'published' AND starts_at BETWEEN ? AND ? RETURNING *",
    ).bind(now, now + DAY).all<Event>();
    const text = "Reminder: “{title}” is on {date}";
    for (const e of soon) {
      const vars = { title: e.title, date: time.dateTime(ctx, e.starts_at) };
      const { results } = await ctx.db.prepare("SELECT user_id, email FROM rsvps WHERE event_id = ? AND status IN ('going', 'maybe')").bind(e.id).all<Rsvp>();
      await notify(ctx, results.flatMap((r) => r.user_id ?? []), { text, vars, url: `/events/${e.id}`, email: true });
      await sendMail(ctx, results.filter((r) => r.email).map((r) => ({ to: r.email!, subject: ctx.t(text, vars), text: `${ctx.t(text, vars)}\n${e.location}\n\n${ctx.origin}/events/${e.id}` })));
    }
  },

  on: {
    async "user.deleted"(ctx, { userId }) {
      const { results } = await ctx.db.prepare("DELETE FROM rsvps WHERE user_id = ? RETURNING event_id").bind(userId).all<{ event_id: number }>();
      for (const r of results.slice(0, 20)) await promote(ctx, r.event_id);
    },
  },
});
