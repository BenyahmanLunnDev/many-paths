// The planner, with the same cases as the Android app's PlannerTest, so both give the same plan.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_SETTINGS, addressLabel, busiestHours, cleanSettings, inRushHour, isRushHour, mainCovers, plan, planSummary, reachable, shareStart, span, startInfo, travelMinutes,
} from "../js/plan.js";
import { covers } from "../js/rows.js";
import { localParts, zonedTime } from "../js/time.js";

const PT = "America/Los_Angeles";
const eugene = { lat: 44.05, lng: -123.09, label: "Eugene, OR" };
const FRIDAY = "2026-12-04";
const SATURDAY = "2026-12-05";
const morning = zonedTime(FRIDAY, 9 * 60, PT);

/** About [miles] north of Eugene. One degree of latitude is 69 miles. */
function meeting(key, start, { miles = 2, fellowship = "AA", attendance = "IN_PERSON", day = 5, duration = 60 } = {}) {
  return {
    key, sourceId: "test", fellowship, name: `Group ${key}`, day, start, duration, tz: PT, attendance,
    locationName: `Church ${key}`, address: null, lat: 44.05 + miles / 69, lng: -123.09, types: [],
    joinUrl: attendance === "IN_PERSON" ? null : "https://zoom.us/j/123456789", joinPhone: null, english: null,
  };
}

const run = (ms, { s = DEFAULT_SETTINGS, now = morning, date = FRIDAY } = {}) => plan(ms, eugene, date, s, now, { viewerTz: PT });
const hm = (t) => {
  const p = localParts(t, PT);
  return p.h * 60 + p.mi;
};
const keys = (list) => list.map((p) => (p.r ?? p).m.key);

test("drive times grow with distance", () => {
  assert.equal(travelMinutes(0.5, "drive"), 5);
  assert.equal(travelMinutes(2, "drive"), 10);
  assert.equal(travelMinutes(5, "drive"), 17);
  assert.equal(travelMinutes(10, "drive"), 27);
  assert.equal(travelMinutes(1, "walk"), 25);
});

test("seven o'clock two miles away fits an evening out", () => {
  const p = run([meeting("seven", 19 * 60)]).fits[0];
  assert.equal(p.travel, 10);
  assert.equal(hm(p.leaveBy), 18 * 60 + 45);
  assert.equal(hm(p.backAt), 20 * 60 + 10);
});

test("leave by rounds earlier and back at rounds later", () => {
  const p = run([meeting("five-miles", 19 * 60, { miles: 5 })]).fits[0];
  assert.equal(hm(p.leaveBy), 18 * 60 + 35);
  assert.equal(hm(p.backAt), 20 * 60 + 20);
});

test("a meeting that runs past back-by is a close call or left out", () => {
  const r = run([meeting("eight", 20 * 60), meeting("eight-thirty", 20 * 60 + 30)]);
  assert.equal(r.fits.length, 0);
  assert.deepEqual(keys(r.close), ["eight"]);
  assert.equal(r.close[0].backLateBy, 10);
});

test("too early to leave is a close call", () => {
  const r = run([meeting("early", 17 * 60 + 30, { day: 6 })], { date: SATURDAY });
  assert.equal(r.fits.length, 0);
  assert.equal(r.close[0].leavesEarlyBy, 15);
});

test("rush hour stretches weekday drives", () => {
  assert.equal(inRushHour(17), 22);
  const s = { ...DEFAULT_SETTINGS, leaveAfter: 16 * 60 };
  const p = run([meeting("five-thirty", 17 * 60 + 30, { miles: 5 })], { s }).fits[0];
  assert.equal(p.travel, 22);
  assert.equal(p.rushThere, true);
  assert.equal(hm(p.leaveBy), 17 * 60);
  assert.equal(p.rushBack, false);
  assert.equal(hm(p.backAt), 18 * 60 + 50);
  const sat = run([meeting("sat", 17 * 60 + 30, { miles: 5, day: 6 })], { s, date: SATURDAY }).fits[0];
  assert.equal(sat.travel, 17);
  assert.equal(sat.rushThere, false);
  const walk = run([meeting("walk", 17 * 60 + 30, { miles: 0.5 })], { s: { ...s, travel: "walk" } }).fits[0];
  assert.equal(walk.travel, 13);
  assert.equal(walk.rushThere, false);
  // Christmas is a Friday this year: no rush hour on a holiday.
  assert.equal(isRushHour(zonedTime("2026-12-25", 17 * 60, PT), zonedTime("2026-12-25", 17 * 60 + 20, PT), PT), false);
  assert.equal(isRushHour(zonedTime(FRIDAY, 18 * 60 + 20, PT), zonedTime(FRIDAY, 18 * 60 + 40, PT), PT), true);
  assert.equal(isRushHour(zonedTime(FRIDAY, 18 * 60 + 30, PT), zonedTime(FRIDAY, 18 * 60 + 50, PT), PT), false);
});

test("rush hour can push a drive over the longest trip", () => {
  const s = { ...DEFAULT_SETTINGS, leaveAfter: 16 * 60 };
  const r = run([meeting("rush", 17 * 60 + 30, { miles: 10 }), meeting("later", 19 * 60 + 30, { miles: 10 })], { s });
  assert.deepEqual(keys([...r.fits, ...r.close, ...r.others]), ["later"]);
});

test("the rest of the day is kept with why it misses", () => {
  const r = run([
    meeting("noon", 12 * 60), meeting("noon-too", 12 * 60, { miles: 3 }), meeting("seven", 19 * 60),
    meeting("nine-thirty", 21 * 60 + 30), meeting("far", 12 * 60, { miles: 25 }),
  ]);
  assert.deepEqual(keys(r.fits), ["seven"]);
  assert.deepEqual(keys(r.others), ["noon", "noon-too", "nine-thirty"]);
  assert.equal(reachable(r), 4);
  assert.equal(r.others[0].leavesEarlyBy, 345);
  assert.deepEqual(busiestHours(r), [[12, 2], [19, 1], [21, 1]]);
});

test("the summary says how many are in reach", () => {
  const s = DEFAULT_SETTINGS;
  const r = run([meeting("noon", 12 * 60), meeting("noon-too", 12 * 60, { miles: 3 }), meeting("seven", 19 * 60)]);
  assert.equal(planSummary(r, s, "that day"),
    "1 of the 3 meetings within 30 min that day fit these times. The busiest start times are noon (2) and 7 PM (1).");
  const none = run([meeting("noon", 12 * 60), meeting("noon-too", 12 * 60, { miles: 3 }), meeting("one", 13 * 60)]);
  assert.equal(planSummary(none, s, "that day"),
    "None of the 3 meetings within 30 min that day let you leave at 5:30 PM and be back by 9:00 PM. " +
    "The busiest start times are noon (2) and 1 PM (1). Try a wider time or a longer trip.");
  assert.equal(planSummary(run([meeting("noon", 12 * 60)]), s, "that day"),
    "The only meeting within 30 min that day doesn't let you leave at 5:30 PM and be back by 9:00 PM. Try a wider time or a longer trip.");
  assert.equal(planSummary(run([]), s, "that day"), "No in-person meetings within 30 min that day. Try a longer trip or another day.");
  assert.equal(span(155), "2 hr 35 min");
});

test("without the trip back only the end counts", () => {
  const r = run([meeting("eight", 20 * 60)], { s: { ...DEFAULT_SETTINGS, countReturn: false } });
  assert.deepEqual(keys(r.fits), ["eight"]);
});

test("today leaves out what you'd already have left for", () => {
  const r = run([meeting("seven", 19 * 60), meeting("seven-thirty", 19 * 60 + 30)], { now: zonedTime(FRIDAY, 18 * 60 + 50, PT) });
  assert.deepEqual(keys(r.fits), ["seven-thirty"]);
});

test("longest trip and programs filter", () => {
  const r = run([meeting("far", 19 * 60, { miles: 25 }), meeting("na", 19 * 60, { fellowship: "NA" }), meeting("aa", 19 * 60)],
    { s: { ...DEFAULT_SETTINGS, fellowships: ["AA"] } });
  assert.deepEqual(keys(r.fits), ["aa"]);
});

test("other days are left out", () => {
  const r = run([meeting("thursday", 19 * 60, { day: 4 })]);
  assert.equal(r.fits.length + r.close.length, 0);
});

test("online meetings only when asked and inside the window", () => {
  const zoom = meeting("zoom", 19 * 60, { attendance: "ONLINE" });
  const late = meeting("late-zoom", 20 * 60 + 30, { attendance: "ONLINE" });
  assert.equal(run([zoom]).online.length, 0);
  const r = run([zoom, late], { s: { ...DEFAULT_SETTINGS, online: true } });
  assert.deepEqual(keys(r.online), ["zoom"]);
  assert.equal(r.fits.length, 0);
});

test("fits are in start order", () => {
  assert.deepEqual(keys(run([meeting("b", 19 * 60 + 30), meeting("a", 18 * 60 + 30)]).fits), ["a", "b"]);
});

test("a closed day isn't planned", () => {
  const m = { ...meeting("seven", 19 * 60), skip: [FRIDAY] };
  assert.equal(run([m]).fits.length, 0);
});

test("Near me lists cover a nearby place inside the same lists", () => {
  const springfield = { lat: 44.05, lng: -123.0 };
  const portland = { lat: 45.52, lng: -122.68 };
  const lane = { id: "lane", centerLat: 44.05, centerLng: -123.09, radiusMiles: 40 };
  assert.equal(mainCovers(eugene, springfield, [lane], covers), true);
  assert.equal(mainCovers(eugene, portland, [lane], covers), false);
  assert.equal(mainCovers(null, springfield, [lane], covers), false);
});

test("a shared plan names a town, never the starting address", () => {
  assert.equal(shareStart({ label: "Eugene, OR", town: true }, null), "Starting in Eugene, OR");
  const home = { name: "Home", label: "100 W 10th Ave, Eugene", town: false };
  assert.equal(shareStart(home, "Eugene, OR"), "Starting near Eugene, OR");
  assert.equal(shareStart({ label: "Spot near Eugene, OR", town: false }, null), null);
});

test("saved settings are checked", () => {
  assert.deepEqual(cleanSettings(null), { ...DEFAULT_SETTINGS, fellowships: [] });
  const s = cleanSettings({ leaveAfter: 1020, backBy: "9", earlyMinutes: 7, travel: "walk", maxTravelMinutes: 45, fellowships: ["AA", "ZZ"], online: true },
    (f) => f !== "ZZ");
  assert.equal(s.leaveAfter, 1020);
  assert.equal(s.backBy, DEFAULT_SETTINGS.backBy);
  assert.equal(s.earlyMinutes, DEFAULT_SETTINGS.earlyMinutes);
  assert.equal(s.travel, "walk");
  assert.equal(s.maxTravelMinutes, 45);
  assert.deepEqual(s.fellowships, ["AA"]);
  assert.equal(s.online, true);
});

test("the start is named the same way everywhere, by what kind of place it is", () => {
  assert.deepEqual(startInfo(null).kind, "none");
  assert.deepEqual(startInfo({ nearMe: true, label: "Eugene, OR 97402", lat: 1, lng: 2 }), { kind: "nearMe", title: "Eugene, OR 97402", sub: "Your Near me place" });
  assert.deepEqual(startInfo({ name: "Home", label: "Spot near Eugene", lat: 1, lng: 2 }), { kind: "saved", title: "Home", sub: "Spot near Eugene" });
  // Older saved starts were labelled "Here · town".
  assert.deepEqual(startInfo({ name: null, here: true, label: "Here · Eugene, OR", lat: 1, lng: 2 }), { kind: "here", title: "My location", sub: "Eugene, OR" });
  assert.deepEqual(startInfo({ name: null, address: true, label: "1166 Oak St, Eugene, OR 97401", lat: 1, lng: 2 }), { kind: "address", title: "1166 Oak St", sub: "Eugene, OR 97401" });
  assert.equal(startInfo({ name: null, town: true, label: "Springfield, OR", lat: 1, lng: 2 }).kind, "town");
  assert.equal(startInfo({ name: null, label: "Spot near Eugene", lat: 1, lng: 2 }).kind, "spot");
});

test("an address from the Census Bureau's finder reads like an address", () => {
  assert.equal(addressLabel("1166 OAK ST, EUGENE, OR, 97401"), "1166 Oak St, Eugene, OR 97401");
  assert.equal(addressLabel("2160 W 11TH AVE, EUGENE, OR, 97402"), "2160 W 11th Ave, Eugene, OR 97402");
  assert.equal(addressLabel("100 N MAIN ST, SAN JOSE, CA"), "100 N Main St, San Jose, CA");
});
