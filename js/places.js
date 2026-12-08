// Finding a town or ZIP code in the index the daily data job builds from meeting addresses
// (v1/places.json), and phone lines near a place. Nothing typed here leaves the device.

import { miles } from "./rows.js";
import { STATES, coordinate, str } from "./text.js";
import { parseFellowship, FELLOWSHIP_ORDER } from "./model.js";


const fold = (s) => s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[.']/g, "").replace(/\s+/g, " ").trim();

/** Places matching what someone typed, best first: [{label, lat, lng}]. */
export function searchPlaces(index, query, limit = 8) {
  const q = fold(query);
  if (!q || !index) return [];
  const zip = q.match(/^(\d{5})(?:-\d{4})?$/);
  if (zip) {
    const hit = index.zips[zip[1]];
    if (!hit) return [];
    const town = nearestPlace(index, hit[0], hit[1]);
    return [{ label: town ? `${town} ${zip[1]}` : zip[1], lat: hit[0], lng: hit[1] }];
  }
  // A state on its own ("Hawaii", "Alaska"): its busiest towns and islands, then any town that
  // happens to share the name.
  const stateOnly = STATES[q];
  if (stateOnly) {
    const inState = index.places.filter((p) => p[1] === stateOnly).sort((a, b) => b[4] - a[4]);
    const named = rankPlaces(index, q, null).filter(([, p]) => p[1] !== stateOnly).map(([, p]) => p);
    return [...inState, ...named].slice(0, limit).map((p) => ({ label: `${p[0]}, ${p[1]}`, lat: p[2], lng: p[3] }));
  }
  // "eugene, or", "eugene or", "eugene, oregon". A trailing state is only a guess
  // ("Port Washington" is a town in New York), so the whole text is tried as a town too.
  const whole = rankPlaces(index, q, null);
  const [town, state] = splitState(q);
  const parsed = state ? rankPlaces(index, town, STATES[state] ?? state.toUpperCase()) : [];
  const merged = [...whole.filter((x) => x[0] === 0), ...parsed, ...whole.filter((x) => x[0] !== 0)];
  const seen = new Set();
  const out = [];
  for (const [, p] of merged) {
    const label = `${p[0]}, ${p[1]}`;
    if (seen.has(label)) continue;
    seen.add(label);
    out.push({ label, lat: p[2], lng: p[3] });
    if (out.length === limit) break;
  }
  return out;
}

function splitState(q) {
  const comma = q.lastIndexOf(",");
  if (comma > 0) return [q.slice(0, comma).trim(), q.slice(comma + 1).trim() || null];
  const m = q.match(/^(.*\S)\s+([a-z]{2})$/);
  if (m && Object.values(STATES).includes(m[2].toUpperCase())) return [m[1], m[2]];
  for (const name of Object.keys(STATES)) {
    if (q.endsWith(" " + name)) return [q.slice(0, -name.length - 1).trim(), name];
  }
  return [q, null];
}

/**
 * The town in a street address someone typed ("1420 Oak St, Eugene, OR 97401", "1420 oak st
 * eugene"): from its ZIP code if it has one, else from the words after the street. Only the town
 * list is used; the street itself is never looked up anywhere.
 */
export function townsInAddress(index, text) {
  if (!index) return [];
  // The last five-digit number, unless it's the house number at the start.
  const zips = [...text.matchAll(/\b(\d{5})(?:-\d{4})?\b/g)].filter((m) => m.index > 0);
  if (zips.length) {
    const hits = searchPlaces(index, zips.at(-1)[1]);
    if (hits.length) return hits;
  }
  const rest = text.replace(/\b\d{5}(?:-\d{4})?\b/g, " ");
  const parts = rest.split(",").map((s) => s.trim()).filter(Boolean);
  for (let i = 1; i < parts.length; i++) {
    const hits = wholeTowns(index, parts.slice(i).join(", "));
    if (hits.length) return hits;
  }
  const words = fold(rest.replace(/,/g, " ")).split(" ").filter(Boolean);
  for (let n = Math.min(4, words.length - 1); n >= 1; n--) {
    const hits = wholeTowns(index, words.slice(-n).join(" "));
    if (hits.length) return hits;
  }
  return [];
}

/** Towns whose whole name is [q] ("eugene", "eugene or", "eugene, oregon"), busiest first. */
function wholeTowns(index, q) {
  const [town, state] = splitState(fold(q));
  const code = state ? STATES[state] ?? state.toUpperCase() : null;
  return rankPlaces(index, town, code).filter(([rank]) => rank === 0).slice(0, 3)
    .map(([, p]) => ({ label: `${p[0]}, ${p[1]}`, lat: p[2], lng: p[3] }));
}

/** [rank, place] pairs: 0 exact name, 1 starts with, 2 a later word starts with; busiest first. */
function rankPlaces(index, town, stateCode) {
  const scored = [];
  for (const p of index.places) {
    // A one-letter state is someone still typing ("Eugene, O").
    if (stateCode && !(stateCode.length < 2 ? p[1].startsWith(stateCode) : p[1] === stateCode)) continue;
    const name = fold(p[0]);
    const rank = name === town ? 0 : name.startsWith(town) ? 1 : name.includes(" " + town) ? 2 : -1;
    if (rank >= 0) scored.push([rank, p]);
  }
  return scored.sort((a, b) => a[0] - b[0] || b[1][4] - a[1][4]);
}

/** "Eugene, OR" for a spot, from the nearest town with meetings, or null when none is close. */
export function nearestPlace(index, lat, lng) {
  let best = null;
  let bestD = Infinity;
  for (const p of index?.places ?? []) {
    const d = miles(lat, lng, p[2], p[3]);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best && bestD < 15 ? `${best[0]}, ${best[1]}` : null;
}

// ---- Phone lines (the Android app's Helplines.kt) ----

export function parseHelplines(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const o of list) {
    if (!o || typeof o !== "object") continue;
    const phones = (Array.isArray(o.phones) ? o.phones : [])
      .map((p) => (str(p, "number") ? { label: str(p, "label") ?? "Phone", number: str(p, "number") } : null))
      .filter(Boolean);
    const lat = coordinate(o, "lat");
    const lng = coordinate(o, "lng");
    const name = str(o, "name");
    if (lat === null || lng === null || !phones.length || !name) continue;
    const website = str(o, "website");
    out.push({
      name,
      fellowship: parseFellowship(str(o, "fellowship")) ?? "OTHER",
      area: str(o, "area"),
      lat,
      lng,
      radiusMiles: typeof o.radiusMiles === "number" ? o.radiusMiles : 60,
      phones,
      website: website && /^https?:\/\//i.test(website) ? website : null,
    });
  }
  return out;
}

/** The closest couple of AA offices and the closest line for each other fellowship. */
export function linesNear(all, area, max = 4) {
  const inRange = all.map((line) => ({ line, d: miles(area.lat, area.lng, line.lat, line.lng) }))
    .filter(({ line, d }) => d <= line.radiusMiles)
    .sort((a, b) => a.d - b.d);
  const picked = [];
  const numbers = new Set();
  for (const item of inRange) {
    const same = picked.filter((p) => p.line.fellowship === item.line.fellowship).length;
    if (same >= (item.line.fellowship === "AA" ? 2 : 1)) continue;
    if (numbers.has(item.line.phones[0].number)) continue;
    picked.push(item);
    numbers.add(item.line.phones[0].number);
    if (picked.length === max) break;
  }
  const rank = (f) => FELLOWSHIP_ORDER.indexOf(f);
  return picked.sort((a, b) => rank(a.line.fellowship) - rank(b.line.fellowship) || a.d - b.d);
}
