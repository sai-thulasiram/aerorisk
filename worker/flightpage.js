// Server-rendered flight pages (/flights/6e-1234/). Pure functions so they can be unit-tested.
// The page shell (head, nav, footer, styles) comes from /_tpl/flight.html, written by the site build.
import { parseFlight } from "./match.js";

const INDIAN = new Set(["6E", "IGO", "AI", "AIC", "IX", "AXB", "QP", "AKJ", "SG", "SEJ"]);

export const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function slugFor(flight) {
  return `${flight.carrier.toLowerCase()}-${flight.number.toLowerCase()}`;
}

export function parseSlug(slug) {
  const m = /^([a-z0-9]{2}|[a-z]{3})-?(\d{1,4}[a-z]?)$/i.exec(String(slug || ""));
  return m ? parseFlight(m[1] + m[2]) : null;
}

export const displayCode = (flight) => `${flight.carrier} ${flight.number}`;

// "Today" for a flight: India time for Indian airlines, UTC otherwise (close enough for European departures).
export function todayFor(carrier, now = new Date()) {
  const offsetMin = INDIAN.has(String(carrier).toUpperCase()) ? 330 : 0;
  return new Date(now.getTime() + offsetMin * 60000).toISOString().slice(0, 10);
}

export function airlineFor(index, carrier) {
  const c = String(carrier).toUpperCase();
  const cfg = index.configs.find((x) => x.operator.iata === c || x.operator.icao === c ||
    (x.group_iata || []).includes(c) || (x.group_icao || []).includes(c));
  return cfg ? cfg.operator : null;
}

// ---------------------------------------------------------------- outbound resources (data/resources.json)

export function fillTemplate(tpl, vars) {
  let missing = false;
  const out = tpl.replace(/\{(\w+)\}/g, (_, k) => {
    const v = vars[k];
    if (v == null || v === "") { missing = true; return ""; }
    return encodeURIComponent(String(v));
  });
  return missing ? null : out;
}

const iata3 = (c) => (c && /^[A-Z]{3}$/.test(String(c).toUpperCase()) ? String(c).toUpperCase() : null);

export function resourceLinks(resources, flight, { origin, destination, date }) {
  if (!resources) return null;
  const carrier = flight.carrier.toUpperCase();
  const key = resources.airlines[carrier] ? carrier : (resources.airline_aliases || {})[carrier] || null;
  const airline = key ? resources.airlines[key] : null;
  const icao = (resources.icao_by_iata || {})[carrier] || (carrier.length === 3 ? carrier : null) || (airline && airline.icao);
  const vars = { iata_lower: carrier.toLowerCase(), number: flight.number, icao,
                 orig: iata3(origin), dest: iata3(destination), date,
                 aerolopa: airline && airline.aerolopa, seatmaps: airline && airline.seatmaps };
  const pick = (list) => list.map((r) => ({ ...r, href: fillTemplate(r.url, vars) })).filter((r) => r.href);
  const airports = [origin, destination].map(iata3).filter(Boolean).map((code) => ({
    code, href: fillTemplate(resources.airport[0].url, { code_lower: code.toLowerCase() }) }));
  return { airline, key, trackers: pick(resources.trackers), turbulence: pick(resources.turbulence),
           seatmaps: pick(resources.seatmaps), airports, india: resources.india };
}

const out = (href, text, id) => `<a href="${esc(href)}" target="_blank" rel="noopener" data-out="${esc(id)}">${esc(text)}</a>`;

function dashboardHtml(links, { flight, code, date, route, seatPath, indian }) {
  if (!links) return "";
  const cards = [];
  const a = links.airline;
  if (a && a.checkin) {
    cards.push(`<div class="dcard"><h3>Check in</h3><p>${esc(a.checkin.window)}</p>
<p>${out(a.checkin.url, `${a.name} check-in`, "checkin")}${a.baggage ? ` · ${out(a.baggage, "Baggage allowance", "baggage")}` : ""}</p>
<p class="small muted"><a href="${esc(a.checkin.source)}" rel="noopener">Source</a></p></div>`);
  }
  const seatLinks = [seatPath ? `<a href="${esc(seatPath)}">Our seat map for this flight</a>` : null,
    ...links.seatmaps.map((r) => out(r.href, r.name, r.id))].filter(Boolean);
  cards.push(`<div class="dcard"><h3>Pick your seat</h3><p>Exit rows, legroom and seats without windows.</p><p>${seatLinks.join(" · ")}</p>
${seatPath ? `<p><a class="luckylink" href="${esc(seatPath)}#lucky">Find your lucky seat</a> (just for fun)</p>` : ""}</div>`);
  cards.push(`<div class="dcard"><h3>Track it</h3><p>Live position, delays and the plane arriving for your flight.</p>
<p>${links.trackers.map((r) => out(r.href, r.name, r.id)).join(" · ")}</p></div>`);
  const turb = links.turbulence[0];
  cards.push(`<div class="dcard"><h3>Will it be bumpy?</h3>
<p>${turb ? `${out(turb.href, `Turbli forecast for ${route.replace(/^ /, "")}`, turb.id)}, free, for ${esc(date)}.` : "Turbli gives a free forecast once the route is known."}</p>
<p><a href="/guides/normal-sounds-and-feelings-on-a-flight/">What's normal on a flight</a> · <a href="/incidents/">Is flying safe? The numbers</a></p></div>`);
  if (links.airports.length) {
    cards.push(`<div class="dcard"><h3>Airports</h3><p>Departures, delays and weather.</p>
<p>${links.airports.map((x) => out(x.href, x.code, "airport")).join(" → ")}</p>
${indian ? `<p>${out(links.india[0].url, links.india[0].name, links.india[0].id)}: paperless, face-based entry at participating Indian airports.</p>` : ""}</div>`);
  }
  if (indian) {
    cards.push(`<div class="dcard"><h3>If it goes wrong</h3><p>Delays, cancellations, refunds or lost bags: complain to the airline first, then on ${out(links.india[1].url, "AirSewa", links.india[1].id)}, the government's portal.</p></div>`);
  }
  return `<section class="dash"><h2>Everything for ${esc(code)}</h2><div class="dgrid">${cards.join("")}</div>
<p class="small muted">Links open other sites. We don't get paid for them.</p></section>`;
}

// ---------------------------------------------------------------- partner card (sponsors.json, built to /_tpl/partners.json)
// At most one card, below everything useful. Nothing shows unless an entry is enabled with an https link (checked at
// build time and again here). "flight-intl" entries need both airport countries known and different.
export function routeScope(leg) {
  const a = leg && leg.origin_country, b = leg && leg.destination_country;
  if (!a || !b) return "unknown";
  return String(a).toUpperCase() === String(b).toUpperCase() ? "domestic" : "international";
}

export function pickPartner(partners, scope) {
  const items = ((partners && partners.items) || []).filter((it) => it && it.enabled && /^https:\/\//.test(String(it.url || "")));
  const has = (it, w) => Array.isArray(it.where) && it.where.includes(w);
  return (scope === "international" && items.find((it) => has(it, "flight-intl"))) || items.find((it) => has(it, "flight")) || null;
}

export function partnerHtml(it) {
  if (!it) return "";
  return `<aside class="sponsor" aria-label="Sponsored link"><p class="sponsor-tag">Sponsored · we may earn a commission, at no cost to you</p>
<div class="sponsor-items"><a class="sponsor-item" href="${esc(it.url)}" target="_blank" rel="sponsored noopener" data-sponsor="${esc(it.id)}">
<strong>${esc(it.title)}</strong><span class="muted small">${esc(it.text || "")}</span><span class="sponsor-cta">${esc(it.cta || "Open")} →</span></a></div></aside>`;
}

const TIER = { exact: "Exact match", likely: "Likely", unavailable: "Not covered yet" };

function legHtml(code, leg) {
  const m = leg.match;
  const cands = m.candidates.map((c) => `<li><a href="${esc(c.path)}">${esc(c.label)}</a> · ` +
    `<a class="luckylink" href="${esc(c.path)}#lucky">lucky seat</a>` +
    (m.tier === "exact" ? "" : c.probability >= 0.995 && !m.uncovered_share ? " — the only version we know of"
      : ` — about ${Math.round(c.probability * 100)}%`) + "</li>").join("") +
    (m.uncovered_share ? `<li>Other versions we haven't mapped yet — about ${Math.round(m.uncovered_share * 100)}%</li>` : "");
  return `<div class="result"><p class="result-head"><strong>${esc(code)}</strong> ${esc(leg.origin || "?")} → ${esc(leg.destination || "?")}` +
    (leg.departure_local ? ` · ${esc(leg.departure_local)}` : "") + "</p>" +
    `<p>${esc((leg.operator && leg.operator.name) || "")} · ${esc(leg.aircraft_model || "aircraft not published yet")}` +
    (leg.registration ? ` · registration ${esc(leg.registration)}` : "") + "</p>" +
    `<p><span class="badge tier-${esc(m.tier)}">${esc(TIER[m.tier] || m.tier)}</span> ${esc(m.reason)}</p>` +
    (cands ? `<ul>${cands}</ul>` : "") + "</div>";
}

function historyHtml(history, index) {
  if (!history.length) return "";
  const label = (id) => { const c = index.configs.find((x) => x.id === id); return c ? `<a href="${esc(c.path)}">${esc(c.label)}</a>` : "—"; };
  const rows = history.map((h) => `<tr><td>${esc(h.date)}</td><td>${esc(h.origin || "?")} → ${esc(h.destination || "?")}</td>` +
    `<td>${esc(h.aircraft_model || "?")}</td><td>${esc(h.registration || "not assigned yet")}</td><td>${label(h.config_id)}</td></tr>`).join("");
  return `<section><h2>Aircraft seen on this flight</h2>
<p class="muted small">From lookups made on this site, so not every day is listed.</p>
<div class="tablewrap"><table class="facts hist"><thead><tr><th>Date</th><th>Route</th><th>Aircraft</th><th>Registration</th><th>Most likely seat map</th></tr></thead>
<tbody>${rows}</tbody></table></div></section>`;
}

// Returns { html, indexable, title }. A page is indexable only when it has real content about the flight.
export function renderFlightPage(tpl, { flight, date, today, result, history, index, liveNote, slug, origin = "", resources = null, partners = null }) {
  const code = displayCode(flight);
  const legs = (result && result.legs) || [];
  const first = legs[0] || history[0] || null;
  const airline = airlineFor(index, flight.carrier);
  const reg = resources ? resourceLinks(resources, flight, {}) : null;
  const airlineName = airline ? airline.name : (legs[0] && legs[0].operator && legs[0].operator.name) ||
    (reg && reg.airline && reg.airline.name) || flight.carrier;
  const route = first && first.origin ? ` ${first.origin} → ${first.destination}` : "";
  const title = `${code}${route}: which plane, seat map, check-in and tracking | MyLuckySeat`;
  const description = `${airlineName} flight ${code}${route}: the aircraft scheduled, its likely seat map, web check-in, ` +
    `live tracking, turbulence forecast and airport links in one place.`;
  const top = legs[0] && legs[0].match && legs[0].match.candidates[0];
  const histCfg = !top && history[0] && history[0].config_id ? index.configs.find((c) => c.id === history[0].config_id) : null;
  const seatPath = top ? top.path : histCfg ? histCfg.path : null;
  const links = resources ? resourceLinks(resources, flight, { origin: first && first.origin, destination: first && first.destination, date }) : null;
  const indianSet = new Set(["6E", "AI", "IX", "QP", "SG"]);
  const indian = Boolean(links && links.key && indianSet.has(links.key));
  const plane = legs[0] && legs[0].aircraft_model ? `, ${legs[0].aircraft_model}` : "";
  const shareText = `My next flight: ${code}${route}${plane}. Plane, seat map, check-in and tracking:`;
  const actions = `<div class="flightactions"><button type="button" class="btn btn-yellow" data-save-flight data-code="${esc(code)}" data-slug="${esc(slug)}" data-date="${esc(date)}" data-route="${esc(route.trim())}">Save this flight</button>
<a class="btn btn-ghost" data-share-wa href="https://wa.me/?text=${esc(encodeURIComponent(`${shareText} ${origin}/flights/${slug}/?date=${date}`))}" target="_blank" rel="noopener">Share on WhatsApp</a></div>`;

  const live = legs.length ? legs.map((l) => legHtml(code, l)).join("")
    : `<p class="note">${esc(liveNote || "No flight found for this number on this date.")}</p>`;
  const seatMaps = index.configs.filter((c) => airline && c.operator.iata === airline.iata)
    .map((c) => `<li><a href="${esc(c.path)}">${esc(c.label)}</a></li>`).join("");

  const band = `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/#flightform">Flights</a> › ${esc(code)}</nav>
<h1>${esc(code)}${esc(route)}</h1>
<p class="lede">${esc(airlineName)} flight ${esc(code)}: which plane it is, its seat map, check-in, tracking and turbulence, in one place. Save it and come back on the day.</p>
${actions}`;
  const status = legs.length ? "found" : history.length ? "history" : "none";
  const meta = `<div id="flightmeta" hidden data-status="${status}" data-carrier="${esc(flight.carrier)}" data-dated="${date === today ? "today" : "other"}"></div>`;
  const guides = [`<a href="/guides/how-to-find-which-aircraft-your-flight-uses/">Which aircraft is my flight?</a>`,
    `<a href="/guides/best-seats-if-you-are-afraid-of-turbulence/">Best seats if you're afraid of turbulence</a>`,
    ...(links && links.key === "6E" ? [`<a href="/guides/best-seats-on-indigo-a320neo-and-a321neo/">Best seats on IndiGo A320neo and A321neo</a>`,
      `<a href="/guides/which-indigo-seats-have-no-window/">Which IndiGo seats have no window?</a>`] : []),
    ...(indian ? [`<a href="/guides/first-flight-checklist-india/">First flight in India: checklist</a>`] : [])];
  const body = `${meta}<section class="lookup"><h2>${date === today ? "Today" : esc(date)}: ${esc(code)}</h2>
${live}
<form class="inline-form" method="get" action="/flights/${esc(slug)}/">
<label>Check another date <input type="date" name="date" value="${esc(date)}" required></label>
<button type="submit">Show</button></form>
<p class="muted small">Flight data: AeroDataBox. Airlines swap aircraft on the day; the seat map at check-in is final.</p></section>
${dashboardHtml(links, { flight, code, date, route, seatPath, indian })}
${historyHtml(history, index)}
${seatMaps ? `<section><h2>${esc(airlineName)} seat maps</h2><ul>${seatMaps}</ul></section>` : ""}
<section><h2>Guides for this trip</h2><ul>${guides.map((g) => `<li>${g}</li>`).join("")}</ul></section>
${partnerHtml(pickPartner(partners, routeScope(legs[0])))}`;

  const jsonld = [{
    "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: `${origin}/` },
      { "@type": "ListItem", position: 2, name: code, item: `${origin}/flights/${slug}/` }]
  }];
  const leg = legs[0];
  if (leg) {
    jsonld.push({
      "@context": "https://schema.org", "@type": "Flight", flightNumber: flight.code,
      provider: { "@type": "Airline", name: airlineName, iataCode: airline ? airline.iata : flight.carrier },
      ...(leg.origin ? { departureAirport: { "@type": "Airport", iataCode: leg.origin } } : {}),
      ...(leg.destination ? { arrivalAirport: { "@type": "Airport", iataCode: leg.destination } } : {}),
      ...(leg.aircraft_model ? { aircraft: leg.aircraft_model } : {}),
      ...(leg.departure_local ? { departureTime: leg.departure_local.replace(" ", "T") } : {}),
    });
  }
  const indexable = (legs.length > 0 || history.length > 0) && date === today;
  const ld = jsonld.map((b) => `<script type="application/ld+json">${JSON.stringify(b).replace(/</g, "\\u003c")}</script>`).join("\n");
  const html = tpl
    .replaceAll("__TITLE__", esc(title))
    .replaceAll("__DESC__", esc(description))
    .replaceAll("__SLUG__", esc(slug))
    .replace("index,follow,max-snippet:-1,max-image-preview:large", indexable ? "index,follow,max-snippet:-1,max-image-preview:large" : "noindex,follow")
    .replace("<!--JSONLD-->", ld)
    .replace("<!--BAND-->", band)
    .replace("<!--BODY-->", body);
  return { html, indexable, title };
}

export function sitemapXml(siteUrl, slugs) {
  const urls = slugs.map((s) => `<url><loc>${esc(siteUrl)}/flights/${esc(s)}/</loc><changefreq>daily</changefreq></url>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>\n`;
}
