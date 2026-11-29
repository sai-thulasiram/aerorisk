import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseAdb, buildResult } from "./match.js";
import { parseSlug, renderFlightPage, sitemapXml, slugFor, todayFor } from "./flightpage.js";

const SITE = new URL("../site/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("api/v1/match-index.json", SITE), "utf8"));
const tpl = readFileSync(new URL("_tpl/flight.tpl", SITE), "utf8");

const adb = [{ number: "6E 1234", codeshareStatus: "IsOperator", airline: { iata: "6E", icao: "IGO", name: "IndiGo" },
  aircraft: { model: "Airbus A321 NEO", reg: "VT-NOF" }, departure: { airport: { iata: "KWI" }, scheduledTime: { local: "2026-11-11 23:45+03:00" } },
  arrival: { airport: { iata: "HYD" } } }];

test("slugs round-trip and normalise", () => {
  assert.equal(slugFor(parseSlug("6e-1234")), "6e-1234");
  assert.equal(slugFor(parseSlug("6E1234")), "6e-1234");
  assert.equal(slugFor(parseSlug("fr-0012")), "fr-12");
  assert.equal(parseSlug("../etc"), null);
  assert.equal(parseSlug("hello-world"), null);
});

test("today uses India time for Indian airlines", () => {
  const now = new Date("2026-11-10T20:00:00Z");     // 01:30 on 11 Nov in India
  assert.equal(todayFor("6E", now), "2026-11-11");
  assert.equal(todayFor("FR", now), "2026-11-10");
});

test("flight page renders live result, history, JSON-LD and stays indexable", () => {
  const flight = parseSlug("6e-1234");
  const result = buildResult({ flight: "6E1234", date: "2026-11-11" }, parseAdb(adb), index);
  const history = [{ date: "2026-11-10", origin: "KWI", destination: "HYD", aircraft_model: "Airbus A321 NEO", registration: "VT-NOE", config_id: "6E-A21N-232Y" }];
  const p = renderFlightPage(tpl, { flight, date: "2026-11-11", today: "2026-11-11", result, history, index, slug: "6e-1234", origin: "https://x.test" });
  assert.ok(p.indexable);
  assert.equal((p.html.match(/<h1/g) || []).length, 1);
  assert.match(p.html, /<title>6E 1234 KWI → HYD: which plane, seat map/);
  assert.match(p.html, /VT-NOF/);
  assert.match(p.html, /VT-NOE/);
  assert.match(p.html, /"@type":"Flight"/);
  assert.match(p.html, /<link rel="canonical" href="https?:\/\/[^"]+\/flights\/6e-1234\/">/);
  assert.match(p.html, /"item":"https:\/\/x\.test\/flights\/6e-1234\/"/);
  assert.ok(!/__TITLE__|__DESC__|__SLUG__|<!--BODY-->|<!--BAND-->|<!--JSONLD-->/.test(p.html));
  assert.ok(!/ style="/.test(p.html), "inline style breaks CSP");
  for (const m of p.html.matchAll(/<script([^>]*)>/g)) assert.ok(/src=|application\/ld\+json|application\/json/.test(m[1]), m[0]);
});

test("pages with nothing to show, other dates and unknown airlines are noindex", () => {
  const flight = parseSlug("6e-9999");
  const empty = renderFlightPage(tpl, { flight, date: "2026-11-11", today: "2026-11-11", result: { legs: [] }, history: [], index, slug: "6e-9999" });
  assert.ok(!empty.indexable);
  assert.match(empty.html, /noindex,follow/);
  const result = buildResult({ flight: "6E1234", date: "2026-11-12" }, parseAdb(adb), index);
  const other = renderFlightPage(tpl, { flight: parseSlug("6e-1234"), date: "2026-11-12", today: "2026-11-11", result, history: [], index, slug: "6e-1234" });
  assert.ok(!other.indexable);
  const qr = renderFlightPage(tpl, { flight: parseSlug("qr-1"), date: "2026-11-11", today: "2026-11-11", result: null, history: [], index, slug: "qr-1", liveNote: "We don't have seat maps for this airline yet." });
  assert.ok(!qr.indexable);
});

test("text from the provider is escaped", () => {
  const evil = [{ ...adb[0], aircraft: { model: "<script>x</script>" } }];
  const result = buildResult({ flight: "6E1234", date: "2026-11-11" }, parseAdb(evil), index);
  const p = renderFlightPage(tpl, { flight: parseSlug("6e-1234"), date: "2026-11-11", today: "2026-11-11", result, history: [], index, slug: "6e-1234" });
  assert.ok(!p.html.includes("<script>x</script>"));
});

test("flight sitemap", () => {
  const x = sitemapXml("https://x.test", ["6e-1234", "fr-12"]);
  assert.match(x, /<loc>https:\/\/x\.test\/flights\/6e-1234\/<\/loc>/);
  assert.match(x, /^<\?xml/);
});

import { resourceLinks, fillTemplate } from "./flightpage.js";
const resources = JSON.parse(readFileSync(new URL("api/v1/resources.json", SITE), "utf8"));

test("outbound links use only verified templates and the right codes", () => {
  const l = resourceLinks(resources, parseSlug("6e-2134"), { origin: "BLR", destination: "DEL", date: "2026-12-01" });
  const hrefs = Object.fromEntries([...l.trackers, ...l.turbulence, ...l.seatmaps].map((r) => [r.id, r.href]));
  assert.equal(hrefs.fr24, "https://www.flightradar24.com/data/flights/6e2134");
  assert.equal(hrefs.flightaware, "https://www.flightaware.com/live/flight/IGO2134");
  assert.equal(hrefs.turbli, "https://turbli.com/BLR/DEL/2026-12-01/");
  assert.equal(hrefs.aerolopa, "https://www.aerolopa.com/6e");
  assert.deepEqual(l.airports.map((a) => a.href), ["https://www.flightradar24.com/data/airports/blr", "https://www.flightradar24.com/data/airports/del"]);
  assert.equal(l.airline.name, "IndiGo");
});

test("unknown airlines and missing routes drop links rather than guess", () => {
  const l = resourceLinks(resources, parseSlug("qr-1"), { origin: null, destination: null, date: "2026-12-01" });
  const ids = [...l.trackers, ...l.turbulence, ...l.seatmaps].map((r) => r.id);
  assert.deepEqual(ids, ["fr24"]);          // no ICAO code, no route, no seat-map slug
  assert.equal(l.airports.length, 0);
  assert.equal(fillTemplate("https://x/{a}/{b}", { a: "1" }), null);
  const ec = resourceLinks(resources, parseSlug("ec-1234"), {});
  assert.ok(ec.trackers.some((r) => r.href === "https://www.flightaware.com/live/flight/EJU1234"));
  assert.equal(ec.airline.name, "easyJet");
});

test("flight page shows the dashboard, save and share", () => {
  const result = buildResult({ flight: "6E1234", date: "2026-11-11" }, parseAdb(adb), index);
  const p = renderFlightPage(tpl, { flight: parseSlug("6e-1234"), date: "2026-11-11", today: "2026-11-11", result, history: [], index,
                                    slug: "6e-1234", origin: "https://x.test", resources });
  for (const s of ["Everything for 6E 1234", "data-save-flight", "wa.me/?text=", "https://www.goindigo.in/web-check-in.html",
                   "https://turbli.com/KWI/HYD/2026-11-11/", "data-out=\"fr24\"", "AirSewa"]) assert.ok(p.html.includes(s), s);
  assert.ok(!/ style="/.test(p.html));
});
