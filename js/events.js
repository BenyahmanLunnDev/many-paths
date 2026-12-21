// Holiday events (alkathons, potlucks, dinners, dances) near the chosen place. The daily data job
// reads them from intergroups' own public event calendars, plus a few entered by hand, into
// v1/events.json; see many-paths-data/builder/events.py.

import { miles } from "./rows.js";
import { clock, dateIn, differsFromViewer, isValidZone, shortDate, viewerZone, zoneShort } from "./time.js";

/** Events reach a little further than meetings: people travel for an alkathon. */
export const EVENT_MILES = 25;

const ms = (iso) => {
  const t = Date.parse(iso ?? "");
  return Number.isFinite(t) ? t : null;
};

/** Start and end as instants, and the zone to show them in. Null when it has no usable start. */
export function eventTimes(e) {
  const start = ms(e.startUtc);
  if (start === null) return null;
  const end = ms(e.endUtc) ?? start + 2 * 3_600_000;
  const tz = e.timezone && isValidZone(e.timezone) ? e.timezone : viewerZone();
  return { start, end: Math.max(end, start), tz };
}

/**
 * Events near [area] that haven't ended, soonest first, each {e, start, end, tz, dist}. dist is
 * null for an event placed only by its list's area (no address); those count when the area is
 * near enough.
 */
export function eventsNear(events, area, radius, now) {
  if (!area || !Array.isArray(events)) return [];
  const reach = Math.max(radius ?? 0, EVENT_MILES);
  const out = [];
  for (const e of events) {
    if (!e || typeof e.title !== "string" || !Number.isFinite(e.latitude) || !Number.isFinite(e.longitude)) continue;
    const times = eventTimes(e);
    if (!times || times.end <= now) continue;
    const d = miles(area.lat, area.lng, e.latitude, e.longitude);
    if (e.approximate) {
      if (d > Math.max(reach, Number.isFinite(e.areaMiles) ? e.areaMiles : 0)) continue;
      out.push({ e, ...times, dist: null });
    } else if (d <= reach) {
      out.push({ e, ...times, dist: d });
    }
  }
  return out.sort((a, b) => a.start - b.start || (a.dist ?? 999) - (b.dist ?? 999));
}

const ALL_DAY_MS = 20 * 3_600_000;

/** "Thu, Dec 24 · 6:00 PM", "Thu, Dec 24, 6:00 PM – Fri, Dec 25, 6:00 PM", "Thu, Dec 24 (all day)". */
export function eventWhen(r) {
  const { start, end, tz } = r;
  const d1 = dateIn(start, tz);
  const d2 = dateIn(end - 1, tz);
  const zone = differsFromViewer(start, tz) ? " " + zoneShort(start, tz) : "";
  if (r.e.allDay || (end - start >= ALL_DAY_MS && clock(start, tz) === "12:00 AM")) {
    return d1 === d2 ? `${shortDate(d1)} (all day)` : `${shortDate(d1)} – ${shortDate(d2)}`;
  }
  if (d1 === d2) return `${shortDate(d1)} · ${clock(start, tz)}${end > start ? `–${clock(end, tz)}` : ""}${zone}`;
  return `${shortDate(d1)}, ${clock(start, tz)} – ${shortDate(d2)}, ${clock(end, tz)}${zone}`;
}

/** "Dec" and "24" for the date tile. */
export function eventTile(r) {
  const [, mo, d] = dateIn(r.start, r.tz).split("-").map(Number);
  return { mon: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][mo - 1], day: String(d) };
}

export const happeningNow = (r, now) => now >= r.start && now < r.end;

/** Plain text to send by text message. */
export function eventShareText(r) {
  const e = r.e;
  const lines = [e.title, eventWhen(r)];
  if (e.place) lines.push(e.place);
  if (e.address) lines.push(e.address);
  else if (e.area) lines.push(`Somewhere in the ${e.area} area`);
  if (e.url) lines.push(`Details: ${e.url}`);
  return lines.join("\n");
}
