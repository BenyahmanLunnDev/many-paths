// node --test tests/   Holiday events near a place (js/events.js).
import { test } from "node:test";
import assert from "node:assert/strict";

import { eventShareText, eventTile, eventTimes, eventWhen, eventsNear, happeningNow } from "../js/events.js";

const eugene = { lat: 44.05, lng: -123.09, label: "Eugene, OR" };
const ev = (over) => ({
  id: "x/1", title: "Christmas Alkathon", start: "2026-12-24T18:00", end: "2026-12-25T18:00",
  startUtc: "2026-12-25T02:00:00Z", endUtc: "2026-12-26T02:00:00Z", timezone: "America/Los_Angeles",
  place: "Alano Club", address: "1 Main St, Springfield, OR 97477", latitude: 44.05, longitude: -123.0,
  url: "https://example.org/event/x/", source: "Example Intergroup", ...over,
});
const now = Date.parse("2026-12-21T20:00:00Z");

test("events near a place: by distance, soonest first, ended ones gone", () => {
  const events = [
    ev({ id: "far", latitude: 45.52, longitude: -122.68 }), // Portland, ~105 miles
    ev({ id: "later", startUtc: "2027-01-01T02:00:00Z", endUtc: "2027-01-01T08:00:00Z" }),
    ev({ id: "soon" }),
    ev({ id: "over", startUtc: "2026-12-20T02:00:00Z", endUtc: "2026-12-20T06:00:00Z" }),
    ev({ id: "nospot", latitude: null, longitude: null }),
    { id: "broken", title: "Party" },
  ];
  const near = eventsNear(events, eugene, 15, now);
  assert.deepEqual(near.map((r) => r.e.id), ["soon", "later"]);
  assert.ok(near[0].dist > 4 && near[0].dist < 6);
  assert.deepEqual(eventsNear(events, null, 15, now), []);
  // Reaches 25 miles even when meetings are shown within 5.
  assert.equal(eventsNear([ev({ latitude: 44.3, longitude: -123.09 })], eugene, 5, now).length, 1);
});

test("an event placed only by its list's area counts within that area", () => {
  const corvallisArea = ev({ id: "area", approximate: true, area: "Corvallis, OR", areaMiles: 40, latitude: 44.56, longitude: -123.26 });
  const near = eventsNear([corvallisArea], eugene, 15, now);
  assert.equal(near.length, 1);
  assert.equal(near[0].dist, null);
  assert.equal(eventsNear([{ ...corvallisArea, areaMiles: 20 }], eugene, 15, now).length, 0);
});

test("when an event is, in its own time zone", () => {
  const r = { e: ev({}), ...eventTimes(ev({})) };
  assert.match(eventWhen(r), /^Thu, Dec 24, 6:00 PM – Fri, Dec 25, 6:00 PM/);
  const evening = ev({ startUtc: "2027-01-01T01:00:00Z", endUtc: "2027-01-01T05:00:00Z" });
  assert.match(eventWhen({ e: evening, ...eventTimes(evening) }), /^Thu, Dec 31 · 5:00 PM–9:00 PM/);
  const allDay = ev({ allDay: true, startUtc: "2026-12-25T08:00:00Z", endUtc: "2026-12-26T07:59:00Z" });
  assert.equal(eventWhen({ e: allDay, ...eventTimes(allDay) }), "Fri, Dec 25 (all day)");
  assert.deepEqual(eventTile(r), { mon: "Dec", day: "24" });
  assert.equal(happeningNow(r, Date.parse("2026-12-25T10:00:00Z")), true);
  assert.equal(happeningNow(r, now), false);
});

test("an event without a usable start is skipped", () => {
  assert.equal(eventTimes(ev({ startUtc: "soon" })), null);
  const noEnd = eventTimes(ev({ endUtc: null }));
  assert.equal(noEnd.end - noEnd.start, 2 * 3_600_000);
  const badZone = eventTimes(ev({ timezone: "Mars/Olympus" }));
  assert.ok(badZone.tz);
});

test("an event's share text", () => {
  const r = { e: ev({}), ...eventTimes(ev({})) };
  const text = eventShareText(r);
  assert.ok(text.startsWith("Christmas Alkathon\nThu, Dec 24"));
  assert.ok(text.includes("1 Main St, Springfield, OR 97477"));
  assert.ok(text.endsWith("Details: https://example.org/event/x/"));
  const area = { e: ev({ address: null, place: null, approximate: true, area: "San Diego, CA" }), ...eventTimes(ev({})) };
  assert.ok(eventShareText(area).includes("Somewhere in the San Diego, CA area"));
});
