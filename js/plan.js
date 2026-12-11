// Plan ahead: meetings that fit a stretch of free time, counting the trip there and back.
// A port of the Android app's plan/Plan.kt, so the website and the apps give the same plan.

import { ONLINE, IN_PERSON, isJoinable } from "./model.js";
import { hasCoordinates, miles, row } from "./rows.js";
import { addDays, holidayOn, localParts, occurrenceOn, weekday, dateIn, zonedTime, zoneOf } from "./time.js";

export const CLOSE_CALL = 15;
export const TRAVEL_LIMITS = [10, 15, 20, 30, 45, 60];
export const EARLY_CHOICES = [0, 5, 10, 15];

export const DEFAULT_SETTINGS = Object.freeze({
  leaveAfter: 17 * 60 + 30,
  backBy: 21 * 60,
  countReturn: true, // "back by" includes getting back to the start, not just the meeting ending
  earlyMinutes: 5,
  travel: "drive",
  maxTravelMinutes: 30,
  fellowships: [],
  online: false,
});

/** Settings read back from storage: anything missing or odd falls back to the default. */
export function cleanSettings(s, knownFellowship = () => true) {
  const d = DEFAULT_SETTINGS;
  const minutes = (v, fallback) => (Number.isInteger(v) && v >= 0 && v < 1440 ? v : fallback);
  const o = s && typeof s === "object" ? s : {};
  return {
    leaveAfter: minutes(o.leaveAfter, d.leaveAfter),
    backBy: minutes(o.backBy, d.backBy),
    countReturn: typeof o.countReturn === "boolean" ? o.countReturn : d.countReturn,
    earlyMinutes: EARLY_CHOICES.includes(o.earlyMinutes) ? o.earlyMinutes : d.earlyMinutes,
    travel: o.travel === "walk" ? "walk" : "drive",
    maxTravelMinutes: TRAVEL_LIMITS.includes(o.maxTravelMinutes) ? o.maxTravelMinutes : d.maxTravelMinutes,
    fellowships: Array.isArray(o.fellowships) ? o.fellowships.filter(knownFellowship) : [],
    online: o.online === true,
  };
}

// ---- Travel time ----

/** Roads wander: a meeting two miles away as the crow flies is about 2.6 miles of driving. */
const ROAD_FACTOR = 1.3;
const WALK_FACTOR = 1.25;
/**
 * Weekday rush hour stretches driving by about a third in most US metro areas (peak-hour
 * congestion indexes run 25-45%). It errs long in small towns, which is the safe side.
 */
export const RUSH_FACTOR = 1.35;
const RUSH = [[7 * 60, 9 * 60], [16 * 60, 18 * 60 + 30]];

/**
 * A rough door-to-door guess from straight-line distance, with no traffic: 3 minutes to get
 * going and park, the first 3 road miles at 25 mph, the next 9 at 35 and the rest at 55.
 * Walking is 3 mph.
 */
export function travelMinutes(straightMiles, travel) {
  if (travel === "walk") return Math.ceil(straightMiles * WALK_FACTOR * 20);
  const road = straightMiles * ROAD_FACTOR;
  const city = (Math.min(road, 3) * 60) / 25;
  const town = (Math.max(Math.min(road, 12) - 3, 0) * 60) / 35;
  const highway = (Math.max(road - 12, 0) * 60) / 55;
  return Math.ceil(3 + city + town + highway);
}

/** A drive of [minutes] in rush hour: the time getting going and parking doesn't stretch. */
export const inRushHour = (minutes) => (minutes <= 3 ? minutes : Math.ceil(3 + (minutes - 3) * RUSH_FACTOR));

/** Whether a drive from [from] to [to] (moments, read in [tz]) touches weekday rush hour. Holidays are off. */
export function isRushHour(from, to, tz) {
  const day = dateIn(from, tz);
  const wd = weekday(day);
  if (wd === 0 || wd === 6 || holidayOn(day)) return false;
  const p = localParts(from, tz);
  const a = p.h * 60 + p.mi;
  let b = 24 * 60;
  if (dateIn(to, tz) === day) {
    const q = localParts(to, tz);
    b = q.h * 60 + q.mi;
  }
  return RUSH.some(([start, end]) => a < end && b > start);
}

// ---- The plan ----

const FIVE = 5 * 60000;
const floor5 = (t) => Math.floor(t / FIVE) * FIVE;
const ceil5 = (t) => Math.ceil(Math.floor(t / 60000) * 60000 / FIVE) * FIVE;
const minutesBetween = (earlier, later) => Math.max(0, Math.trunc((later - earlier) / 60000));

function timeWindow(date, s, tz, overnight) {
  return [zonedTime(date, s.leaveAfter, tz), zonedTime(overnight ? addDays(date, 1) : date, s.backBy, tz)];
}

/**
 * Meetings on [date] that can be reached from [from] ({lat, lng}): leave no earlier than the
 * window opens, arrive [earlyMinutes] before the start, and be back (or done) by the time it
 * closes. Ones you'd already have had to leave for are left out. Weekday drives that touch rush
 * hour take longer, and the longest trip counts that.
 *
 * Returns { fits, close, online, others }: close calls miss the window by [CLOSE_CALL] minutes or
 * less, and others are the rest that day within the longest trip.
 */
export function plan(meetings, from, date, s, now, { englishOnly = true, viewerTz } = {}) {
  const overnight = s.backBy <= s.leaveAfter;
  const driving = s.travel !== "walk";
  const fits = [];
  const close = [];
  const others = [];
  for (const m of meetings) {
    if (m.attendance === ONLINE || !hasCoordinates(m)) continue;
    if (s.fellowships.length && !s.fellowships.includes(m.fellowship)) continue;
    const dist = miles(from.lat, from.lng, m.lat, m.lng);
    const base = travelMinutes(dist, s.travel);
    if (base > s.maxTravelMinutes) continue;
    const tz = zoneOf(m);
    const [opens, closes] = timeWindow(date, s, tz, overnight);
    const starts = [occurrenceOn(m, date, tz), overnight ? occurrenceOn(m, addDays(date, 1), tz) : null].filter((x) => x !== null);
    for (const start of starts) {
      const end = start + m.duration * 60000;
      const rushThere = driving && isRushHour(start - (base + s.earlyMinutes) * 60000, start, tz);
      const there = rushThere ? inRushHour(base) : base;
      if (there > s.maxTravelMinutes) continue;
      const rushBack = driving && s.countReturn && isRushHour(end, end + base * 60000, tz);
      const back = rushBack ? inRushHour(base) : base;
      const leaveBy = floor5(start - (there + s.earlyMinutes) * 60000);
      if (leaveBy < now) continue;
      const backAt = ceil5(s.countReturn ? end + back * 60000 : end);
      const leavesEarlyBy = minutesBetween(leaveBy, opens);
      const backLateBy = minutesBetween(closes, backAt);
      const p = {
        r: row(m, start, tz, dist), travel: there, back, leaveBy, backAt, leavesEarlyBy, backLateBy,
        miss: leavesEarlyBy + backLateBy, rushThere, rushBack,
      };
      if (p.miss === 0) fits.push(p);
      else if (p.miss <= CLOSE_CALL) close.push(p);
      else others.push(p);
    }
  }
  const inPerson = new Set([...fits, ...close].map((p) => p.r.m.key));
  let online = [];
  if (s.online) {
    const tz = viewerTz;
    const [opens, closes] = timeWindow(date, s, tz, overnight);
    for (const m of meetings) {
      if (m.attendance === IN_PERSON || !isJoinable(m) || inPerson.has(m.key)) continue;
      if (s.fellowships.length && !s.fellowships.includes(m.fellowship)) continue;
      if (englishOnly && m.english === false) continue;
      const start = occurrenceOn(m, date, tz);
      if (start === null || start < opens || start < now || start + m.duration * 60000 > closes) continue;
      online.push(row(m, start, tz, null));
    }
    online = online.sort((a, b) => a.start - b.start);
  }
  const order = (a, b) => a.r.start - b.r.start || a.travel - b.travel;
  return {
    fits: fits.sort(order),
    close: close.sort((a, b) => a.miss - b.miss || order(a, b)),
    online,
    others: others.sort(order),
  };
}

/** In-person meetings that day within the longest trip, whether or not they fit. */
export const reachable = (r) => r.fits.length + r.close.length + r.others.length;

/**
 * The hours of the day when most reachable meetings start, busiest first, as [hour 0-23, how
 * many]. Shown when few fit, so a thin plan isn't mistaken for a thin list.
 */
export function busiestHours(r, top = 3) {
  const counts = new Map();
  for (const p of [...r.fits, ...r.close, ...r.others]) {
    const h = localParts(p.r.start, p.r.tz).h;
    counts.set(h, (counts.get(h) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, top);
}

/**
 * Whether the meetings already loaded for the Near me place also cover [place]: close by (NA
 * is loaded for 60 miles around it), and inside the same regional lists. Otherwise the planner
 * loads the lists around [place] itself.
 */
export function mainCovers(main, place, sources, coversFn) {
  if (!main) return false;
  if (miles(main.lat, main.lng, place.lat, place.lng) > 20) return false;
  return sources.filter((s) => s.centerLat != null && s.centerLng != null && s.radiusMiles != null)
    .every((s) => coversFn(s, main.lat, main.lng) === coversFn(s, place.lat, place.lng));
}

// ---- Words ----

const pad2 = (n) => String(n).padStart(2, "0");

/** "5:30 PM" for minutes after midnight. */
export function clockText(minutes) {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${pad2(m)} ${h < 12 ? "AM" : "PM"}`;
}

/** "17:30" for an <input type="time">. */
export const inputTime = (minutes) => `${pad2(Math.floor(minutes / 60) % 24)}:${pad2(minutes % 60)}`;

/** Minutes after midnight from "17:30", or null. */
export function parseInputTime(v) {
  const m = /^(\d{1,2}):(\d{2})/.exec(v ?? "");
  if (!m) return null;
  const h = +m[1];
  const mi = +m[2];
  return h < 24 && mi < 60 ? h * 60 + mi : null;
}

/** "40 min", "1 hr", "2 hr 35 min". */
export function span(minutes) {
  if (minutes < 60) return `${minutes} min`;
  if (minutes % 60 === 0) return `${minutes / 60} hr`;
  return `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
}

/** "noon", "7 PM". */
export function hourText(hour) {
  if (hour === 0) return "midnight";
  if (hour === 12) return "noon";
  return hour < 12 ? `${hour} AM` : `${hour - 12} PM`;
}

const verb = (s) => (s.travel === "walk" ? "walk" : "drive");

/** "Leave by 6:35 PM · 18 min drive · back about 8:45 PM". [clock] formats a moment in the meeting's zone. */
export function fitNote(p, s, clock) {
  let out = `Leave by ${clock(p.leaveBy, p.r.tz)} · ${p.travel} min ${verb(s)}`;
  const both = p.rushThere && p.rushBack;
  if (p.rushThere && !both) out += " in rush hour";
  if (s.countReturn) out += ` · back about ${clock(p.backAt, p.r.tz)}`;
  if (p.rushBack && !both) out += " with rush hour";
  if (both) out += " · rush hour both ways";
  return out;
}

export function missNote(p, s, clock) {
  return [
    p.leavesEarlyBy > 0 ? `Leave by ${clock(p.leaveBy, p.r.tz)}, ${span(p.leavesEarlyBy)} before you can go` : null,
    p.backLateBy > 0 ? `${s.countReturn ? "Back about" : "Ends"} ${clock(p.backAt, p.r.tz)}, ${span(p.backLateBy)} late` : null,
  ].filter(Boolean).join(" · ");
}

/**
 * How a shared plan says where it starts: a town as it is; anything else (a street address, a
 * saved Home, a spot on the map, the phone's location) only by its nearest town, so a shared plan
 * never gives away an address. Null when there's no town to name.
 */
export function shareStart(place, nearestTown) {
  if (place.town) return `Starting in ${place.label}`;
  return nearestTown ? `Starting near ${nearestTown}` : null;
}

/**
 * How the plan names its start, in one place for the form, its menu and the map: [title] in
 * bold, [sub] under it saying what kind of place it is, and [kind] for the icon. The same words
 * everywhere, so "Near me", "My location" and a saved Home never read as the same thing.
 */
export function startInfo(place) {
  if (!place) return { kind: "none", title: "Choose where you'll start", sub: "A town, an address, your location or a spot on a map" };
  if (place.nearMe) return { kind: "nearMe", title: place.label, sub: "Your Near me place" };
  if (place.name) return { kind: "saved", title: place.name, sub: place.label };
  if (place.here) return { kind: "here", title: "My location", sub: place.label.replace(/^Here · /, "") };
  if (place.address) {
    const [street, ...rest] = place.label.split(", ");
    return { kind: "address", title: street, sub: rest.join(", ") || "Street address" };
  }
  if (place.town) return { kind: "town", title: place.label, sub: "From the middle of town" };
  return { kind: "spot", title: place.label, sub: "A spot picked on the map" };
}

const titleWord = (w) => (/^(N|S|E|W|NE|NW|SE|SW|PO)$/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase());

/**
 * The Census Bureau's address finder answers in capitals ("1166 OAK ST, EUGENE, OR, 97401");
 * this makes it read like an address: "1166 Oak St, Eugene, OR 97401".
 */
export function addressLabel(matched) {
  const parts = String(matched ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 3) return parts.map((p) => p.split(/\s+/).map(titleWord).join(" ")).join(", ");
  const [street, city, state, zip] = parts;
  const words = (t) => t.split(/\s+/).map(titleWord).join(" ");
  return `${words(street)}, ${words(city)}, ${state}${zip ? ` ${zip}` : ""}`;
}

/**
 * One line under the count: how many in-person meetings are in reach that day and how many fit,
 * and when few do, when most of them start, so a thin plan doesn't read as a thin list.
 */
export function planSummary(r, s, dayWords) {
  const within = `within ${s.maxTravelMinutes} min`;
  const n = reachable(r);
  if (n === 0) return `No in-person meetings ${within} ${dayWords}. Try a longer trip or another day.`;
  const busiest = n < 3 ? [] : busiestHours(r).sort((a, b) => a[0] - b[0]).map(([h, c]) => `${hourText(h)} (${c})`);
  const busy = busiest.length === 0 ? ""
    : busiest.length === 1 ? ` The busiest start time is ${busiest[0]}.`
      : ` The busiest start times are ${busiest.slice(0, -1).join(", ")} and ${busiest[busiest.length - 1]}.`;
  const meetings = n === 1 ? "meeting" : "meetings";
  const times = `leave at ${clockText(s.leaveAfter)} and be ${s.countReturn ? "back" : "done"} by ${clockText(s.backBy)}`;
  const fits = r.fits.length;
  if (fits === 0 && n === 1) return `The only meeting ${within} ${dayWords} doesn't let you ${times}. Try a wider time or a longer trip.`;
  if (fits === 0) return `None of the ${n} ${meetings} ${within} ${dayWords} let you ${times}.${busy} Try a wider time or a longer trip.`;
  if (fits < 5 && n > fits) return `${fits} of the ${n} ${meetings} ${within} ${dayWords} fit these times.${busy}`;
  return `${fits} of the ${n} ${meetings} ${within} ${dayWords} fit these times.`;
}

/** The trip settings in a line: "Drive up to 30 min · arrive 5 min early · online too". */
export function tripSummary(s) {
  return [
    `${s.travel === "walk" ? "Walk" : "Drive"} up to ${s.maxTravelMinutes} min`,
    s.earlyMinutes === 0 ? "arrive on time" : `arrive ${s.earlyMinutes} min early`,
    s.online ? "online too" : null,
  ].filter(Boolean).join(" · ");
}
