import type { Ctx } from "../../plugin-api.ts";
import type { Event } from "./rsvp.ts";

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");
const escape = (s: string) => s.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");

/** Lines longer than 75 bytes must be folded, without splitting a character. */
function fold(line: string): string {
  let out = "", size = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (size + n > 74) { out += "\r\n "; size = 1; }
    out += ch;
    size += n;
  }
  return out;
}

export function calendar(ctx: Ctx, events: Event[]): string {
  const host = new URL(ctx.origin).host;
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//community-cms//EN", `X-WR-CALNAME:${escape(ctx.setting("site.name"))}`,
    ...events.flatMap((e) => [
      "BEGIN:VEVENT", `UID:event-${e.id}@${host}`, `DTSTAMP:${stamp(Date.now())}`, `DTSTART:${stamp(e.starts_at)}`,
      `DTEND:${stamp(e.ends_at ?? e.starts_at + 3_600_000)}`, `SUMMARY:${escape(e.title)}`,
      ...(e.location ? [`LOCATION:${escape(e.location)}`] : []),
      `URL:${ctx.origin}/events/${e.id}`, `STATUS:${e.status === "cancelled" ? "CANCELLED" : "CONFIRMED"}`, "END:VEVENT",
    ]),
    "END:VCALENDAR", "",
  ].map(fold).join("\r\n");
}
