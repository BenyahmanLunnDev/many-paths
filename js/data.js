// Fetching meeting lists in the browser. Everything comes from the daily copy on GitHub
// Pages (many-paths-data), NA included: the data job splits NA's daily export into map
// squares and the page loads the squares near the chosen place. Group websites and NA's
// live search are never contacted from here.

import { bmltNearbyUrl, parseBmlt, parseTsml } from "./parse.js";
import { covers, dedupe, resolveTimeZones, squaresNear } from "./rows.js";
import { parseHelplines } from "./places.js";
import { dateIn, viewerZone } from "./time.js";

export const DATA = "https://benyahmanlunndev.github.io/many-paths-data/v1/";

async function getJson(url, timeoutMs = 45000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (e) {
    if (e.name === "AbortError") throw new Error("The list took too long to arrive");
    if (e instanceof TypeError) throw new Error("No internet connection");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

let catalogPromise = null;

/** Every list the apps know about, and today's build report (which lists have a copy). */
export function loadCatalog(force = false) {
  if (!catalogPromise || force) {
    catalogPromise = Promise.all([getJson(DATA + "sources.json"), getJson(DATA + "manifest.json")])
      .then(([sources, manifest]) => ({ sources, manifest }))
      .catch((e) => {
        catalogPromise = null;
        throw e;
      });
  }
  return catalogPromise;
}

const isRegional = (s) => s.centerLat != null && s.centerLng != null && s.radiusMiles != null;

/** Lists worth reading for [area] (null: no place chosen yet). */
export function relevantSources(sources, area) {
  return sources.filter((s) => {
    if (s.kind === "LINK" || s.kind === "PERSONAL") return false;
    if (s.kind === "BMLT_NEARBY") return Boolean(area);
    if (isRegional(s)) return Boolean(area) && covers(s, area.lat, area.lng);
    return true;
  });
}

const parsedFeeds = new Map(); // id → { stamp, meetings }

/** NA near [area] from the daily copy's map squares (the same fields NA's live search returns). */
async function loadSquares(source, manifest, area, radius) {
  const index = await getJson(DATA + source.squares);
  // A wide fixed circle, as the live search used, so changing the distance doesn't reload.
  const keys = squaresNear(index, area.lat, area.lng, radius <= 50 ? 60 : 110);
  const stamp = `${index.generatedAt}|${keys.join(",")}`;
  const memo = parsedFeeds.get(source.id);
  let meetings = memo?.stamp === stamp ? memo.meetings : null;
  if (!meetings) {
    const dir = source.squares.slice(0, source.squares.lastIndexOf("/") + 1);
    const parts = await Promise.all(keys.map((k) => getJson(`${DATA}${dir}${k}.json`)));
    meetings = parseBmlt(parts.flat(), source);
    parsedFeeds.set(source.id, { stamp, meetings });
  }
  const report = manifest.sources?.[source.id];
  return { ...ok(source, meetings), state: report?.status === "previous" ? "STALE" : "OK", fetchedAt: index.generatedAt };
}

async function loadSource(source, manifest, area, radius, today) {
  if (source.kind === "BMLT_NEARBY" && source.squares) return loadSquares(source, manifest, area, radius);
  if (source.kind === "BMLT_NEARBY") {
    const url = bmltNearbyUrl(source.url, area.lat, area.lng, radius);
    const memo = parsedFeeds.get(source.id);
    if (memo && memo.stamp === url && Date.now() - memo.at < 6 * 3600000) return ok(source, memo.meetings);
    const meetings = parseBmlt(await getJson(url), source);
    parsedFeeds.set(source.id, { stamp: url, at: Date.now(), meetings });
    return ok(source, meetings);
  }
  const report = manifest.sources?.[source.id];
  if (!report || !["ok", "previous"].includes(report.status)) {
    if (source.restricted) return { source, state: "RESTRICTED", count: 0, meetings: [] };
    return { source, state: "ERROR", count: 0, meetings: [], message: "No copy of this list today" };
  }
  const stamp = `${report.fetchedAt}|${today}`;
  const memo = parsedFeeds.get(source.id);
  let meetings = memo?.stamp === stamp ? memo.meetings : null;
  if (!meetings) {
    const data = await getJson(`${DATA}feeds/${encodeURIComponent(source.id)}.json`);
    meetings = source.kind === "BMLT_ONLINE" ? parseBmlt(data, source) : parseTsml(data, source, today);
    parsedFeeds.set(source.id, { stamp, meetings });
  }
  return { ...ok(source, meetings), state: report.status === "previous" ? "STALE" : "OK", fetchedAt: report.fetchedAt };
}

const ok = (source, meetings) => ({ source, state: "OK", count: meetings.length, meetings });

/** The big lists of online meetings only (NA's, AA's Online Intergroup): nothing for "Near me". */
const onlineOnly = (s) => s.kind === "BMLT_ONLINE" || s.allOnline === true;

/**
 * Loads every relevant list. [phase] "nearby" skips the big online-only lists so the first
 * screen fills quickly; "all" includes them.
 */
export async function loadMeetings({ area, radius, phase = "all", force = false }) {
  const { sources, manifest } = await loadCatalog(force);
  const today = dateIn(Date.now(), viewerZone());
  const wanted = relevantSources(sources, area).filter((s) => phase === "all" || !onlineOnly(s));
  const results = await Promise.all(wanted.map((s) =>
    loadSource(s, manifest, area, radius, today).catch((e) => ({ source: s, state: "ERROR", count: 0, meetings: [], message: e.message }))));
  const meetings = resolveTimeZones(dedupe(results.flatMap((r) => r.meetings)));
  const statuses = results.map(({ meetings: _, ...status }) => status);
  return { meetings, statuses, sources, generatedAt: manifest.generatedAt };
}

let helplinesPromise = null;
export function loadHelplines() {
  helplinesPromise ??= Promise.all(["helplines.json", "aa_helplines.json"].map((name) =>
    getJson(DATA + name).then(parseHelplines).catch(() => [])))
    .then((lists) => lists.flat());
  return helplinesPromise;
}

let eventsPromise = null;
/** Holiday events from the daily data ({window, events}); an empty list when there are none or it fails. */
export function loadEvents() {
  eventsPromise ??= getJson(DATA + "events.json", 30000)
    .then((d) => ({ window: d?.window ?? null, events: Array.isArray(d?.events) ? d.events : [] }))
    .catch(() => {
      eventsPromise = null;
      return { window: null, events: [] };
    });
  return eventsPromise;
}

let placesPromise = null;
export function loadPlaces() {
  placesPromise ??= getJson(DATA + "places.json").catch((e) => {
    placesPromise = null;
    throw e;
  });
  return placesPromise;
}

let addressCalls = 0;

/**
 * A U.S. street address's spot, from the Census Bureau's free address finder: only when someone
 * chooses to look up the address they typed, and only that address goes. Its answer comes as a
 * script (it doesn't answer other sites' fetches), checked here before it's used. Resolves to
 * {lat, lng, matched} or null when it doesn't know the address.
 */
export function findAddress(address, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const name = `manyPathsAddress${++addressCalls}`;
    const script = document.createElement("script");
    const finish = (value, error) => {
      clearTimeout(timer);
      delete window[name];
      script.remove();
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => finish(null, new Error("The address finder didn't answer")), timeoutMs);
    window[name] = (data) => {
      const hit = data?.result?.addressMatches?.[0];
      const lat = Number(hit?.coordinates?.y);
      const lng = Number(hit?.coordinates?.x);
      finish(hit && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
        ? { lat, lng, matched: String(hit.matchedAddress ?? address) }
        : null);
    };
    script.onerror = () => finish(null, new Error("Couldn't reach the address finder"));
    script.referrerPolicy = "no-referrer";
    script.src = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=jsonp" +
      `&callback=${name}&address=${encodeURIComponent(address.slice(0, 200))}`;
    document.head.append(script);
  });
}

/** OpenStreetMap's search, only for places the meeting index doesn't know. */
export async function searchOpenStreetMap(query) {
  const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&countrycodes=us,ca,pr,gu,vi,as,mp&q=" +
    encodeURIComponent(query);
  const results = await getJson(url, 15000);
  return (Array.isArray(results) ? results : []).map((r) => {
    const a = r.address ?? {};
    const town = a.city ?? a.town ?? a.village ?? a.hamlet ?? a.county ?? r.name;
    // Territories have no state in OpenStreetMap; their country code is the "state" (PR, GU).
    const territory = ["pr", "gu", "vi", "as", "mp"].includes(a.country_code) ? a.country_code.toUpperCase() : null;
    const state = (a["ISO3166-2-lvl4"] ?? "").split("-")[1] ?? territory ?? a.state;
    const label = [town, state].filter(Boolean).join(", ") || r.display_name;
    return { label, lat: Number(r.lat), lng: Number(r.lon) };
  }).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
}
