import { UserError, notify, sendMail, sha256, type Ctx } from "../../plugin-api.ts";

export interface Event {
  id: number; title: string; body: string; location: string; starts_at: number; ends_at: number | null;
  capacity: number | null; max_party: number; deadline: number | null; rsvp: "members" | "anyone" | "off";
  members_only: number; status: "draft" | "published" | "cancelled"; user_id: number | null; seats_taken: number;
}
export type Answer = "going" | "maybe" | "declined";
export interface Rsvp {
  id: number; event_id: number; user_id: number | null; name: string; email: string | null;
  status: Answer | "waitlist"; party: number; note: string; checked_in_at: number | null; created_at: number;
}

export const SELECT_EVENT = `SELECT e.*, (SELECT COALESCE(SUM(party), 0) FROM rsvps r WHERE r.event_id = e.id AND r.status = 'going') AS seats_taken FROM events e`;

export const closesAt = (e: Event) => e.deadline ?? e.starts_at;
export const isOpen = (e: Event) => e.rsvp !== "off" && e.status === "published" && closesAt(e) > Date.now();

/** True when `party` more people fit, not counting the response `self`. */
const FITS = (event: string, self: string, party: string) => `((SELECT capacity FROM events WHERE id = ${event}) IS NULL OR
  (SELECT COALESCE(SUM(party), 0) FROM rsvps WHERE event_id = ${event} AND status = 'going' AND id != ${self}) + ${party}
    <= (SELECT capacity FROM events WHERE id = ${event}))`;

type Who = { userId: number } | { name: string; email: string; token: string };

/**
 * Saves a response and returns its final status. Seats are counted inside the same
 * SQL statement that saves the response, so two people cannot take the last seat.
 */
export async function respond(ctx: Ctx, event: Event, who: Who, answer: Answer, party: number, note: string): Promise<Rsvp["status"]> {
  const now = Date.now();
  if ("userId" in who) {
    const mine = await ctx.db.prepare("SELECT id FROM rsvps WHERE event_id = ? AND user_id = ?").bind(event.id, who.userId).first<{ id: number }>();
    if (mine) return change(ctx, event, mine.id, answer, party, note);
  }
  const [userId, name, email, token] = "userId" in who ? [who.userId, "", null, null] : [null, who.name, who.email, await sha256(who.token)];
  const row = await ctx.db.prepare(
    `INSERT INTO rsvps (event_id, user_id, name, email, token_hash, status, party, note, created_at, queued_at)
     SELECT ?1, ?2, ?3, ?4, ?5, CASE WHEN ?6 = 'going' AND NOT ${FITS("?1", "0", "?7")} THEN 'waitlist' ELSE ?6 END, ?7, ?8, ?9, ?9
     WHERE true ON CONFLICT DO NOTHING RETURNING status`,
  ).bind(event.id, userId, name, email, token, answer, party, note, now).first<{ status: Rsvp["status"] }>();
  if (!row) throw new UserError("We already have a response from this email. Use the link you got when you responded, or talk to the organizers.");
  return row.status;
}

/** Changes a response. Someone who already has a seat never loses it by asking for more seats than there are. */
export async function change(ctx: Ctx, event: Event, id: number, answer: Answer, party: number, note: string): Promise<Rsvp["status"]> {
  const row = await ctx.db.prepare(
    `UPDATE rsvps SET
       queued_at = CASE WHEN status = 'waitlist' THEN queued_at ELSE ?5 END,
       status = CASE WHEN ?2 = 'going' AND NOT ${FITS("?6", "?1", "?3")} THEN 'waitlist' ELSE ?2 END,
       party = ?3, note = ?4
     WHERE id = ?1 AND NOT (status = 'going' AND ?2 = 'going' AND NOT ${FITS("?6", "?1", "?3")})
     RETURNING status`,
  ).bind(id, answer, party, note, Date.now(), event.id).first<{ status: Rsvp["status"] }>();
  if (!row) throw new UserError("There are not enough seats left for that many people. Your earlier response is unchanged.");
  await promote(ctx, event.id);
  return row.status;
}

/** Gives free seats to the waitlist, in order of arrival, and tells those who got one. */
export async function promote(ctx: Ctx, eventId: number): Promise<void> {
  const event = await ctx.db.prepare("SELECT * FROM events WHERE id = ? AND status = 'published' AND starts_at > ?").bind(eventId, Date.now()).first<Event>();
  if (!event) return;
  const { results: queue } = await ctx.db.prepare("SELECT id FROM rsvps WHERE event_id = ? AND status = 'waitlist' ORDER BY queued_at, id LIMIT 50")
    .bind(eventId).all<{ id: number }>();
  if (!queue.length) return;
  const outcome = await ctx.db.batch<Rsvp>(queue.map((r) => ctx.db.prepare(
    `UPDATE rsvps SET status = 'going' WHERE id = ?1 AND status = 'waitlist' AND ${FITS("?2", "?1", "rsvps.party")} RETURNING *`,
  ).bind(r.id, eventId)));
  const lucky = outcome.flatMap((r) => r.results);
  const text = "You have a seat at “{title}”";
  await notify(ctx, lucky.flatMap((r) => r.user_id ?? []), { text, vars: { title: event.title }, url: `/events/${eventId}`, email: true });
  const guests = lucky.filter((r) => r.email);
  if (guests.length) {
    await sendMail(ctx, guests.map((r) => ({
      to: r.email!, subject: ctx.t(text, { title: event.title }), text: `${ctx.t(text, { title: event.title })}\n\n${ctx.origin}/events/${eventId}`,
    })));
  }
}
