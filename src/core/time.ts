import type { Ctx } from "./types.ts";

// Creating a formatter is slow compared with using one, so they are kept.
const cache = new Map<string, Intl.DateTimeFormat>();

function formatter(locale: string, tz: string, name: string, options: Intl.DateTimeFormatOptions) {
  const key = `${locale}|${tz}|${name}`;
  let f = cache.get(key);
  if (!f) cache.set(key, (f = new Intl.DateTimeFormat(locale, { ...options, timeZone: tz })));
  return f;
}

export function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

type Where = Pick<Ctx, "locale" | "tz">;

export const date = (ctx: Where, ms: number) =>
  formatter(ctx.locale, ctx.tz, "date", { dateStyle: "medium" }).format(ms);
export const dateTime = (ctx: Where, ms: number) =>
  formatter(ctx.locale, ctx.tz, "dateTime", { dateStyle: "medium", timeStyle: "short" }).format(ms);
export const longDate = (ctx: Where, ms: number) =>
  formatter(ctx.locale, ctx.tz, "long", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(ms);
export const time = (ctx: Where, ms: number) =>
  formatter(ctx.locale, ctx.tz, "time", { timeStyle: "short" }).format(ms);
export const month = (ctx: Where, ms: number) =>
  formatter(ctx.locale, ctx.tz, "month", { month: "short" }).format(ms).replace(".", "");
export const day = (ctx: Where, ms: number) =>
  formatter(ctx.locale, ctx.tz, "day", { day: "numeric" }).format(ms);

/** "2026-05-01T19:30" in the site's time zone, as <input type="datetime-local"> expects. */
export function toLocal(tz: string, ms: number): string {
  const f = formatter("en-CA", tz, "local", {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Reads a datetime-local value as a moment in the site's time zone. Null when empty or invalid. */
export function fromLocal(tz: string, value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const wall = Date.parse(value.slice(0, 16) + ":00Z");
  if (Number.isNaN(wall)) return null;
  const offset = (ms: number) => Date.parse(toLocal(tz, ms) + ":00Z") - ms;
  // The second pass settles times close to a daylight saving change.
  const guess = wall - offset(wall);
  return wall - offset(guess);
}
