import { chromium } from "playwright";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const b = await chromium.launch();
const ctx = await b.newContext({ userAgent: UA });
const page = await ctx.newPage();
page.on("console", (m) => { if (["error", "warning"].includes(m.type())) console.log("CONSOLE", m.type(), m.text().slice(0, 300)); });
page.on("requestfailed", (r) => console.log("FAILED", r.url(), r.failure() && r.failure().errorText));
page.on("request", (r) => { if (/umami|\/u\//.test(r.url())) console.log("REQ", r.method(), r.url(), r.postData() ? r.postData().slice(0, 400) : "", JSON.stringify({ cache: r.headers()["x-umami-cache"] ? "yes" : "no" })); });
page.on("response", async (r) => {
  if (!/umami|\/u\//.test(r.url())) return;
  let body = ""; try { body = (await r.text()).slice(0, 600); } catch (_) {}
  console.log("RES", r.status(), r.url(), r.url().endsWith(".js") ? `(${body.length}+ chars js)` : body);
  const m = body.match(/"?cache"?\s*:\s*"([^"]+)"/) || body.match(/^([\w-]+\.[\w-]+\.[\w-]+)$/);
  if (m) { try { console.log("TOKEN", Buffer.from(m[1].split(".")[1], "base64url").toString()); } catch (e) {} }
});
for (const path of ["/", "/guides/", "/incidents/", "/seat-maps/"]) {
  console.log("\n=== GOTO", path);
  await page.goto("https://myluckyseat.in" + path, { waitUntil: "load" });
  await page.waitForTimeout(4000);
  if (path === "/") console.log("TAG", await page.evaluate(() => { const s = document.querySelector('script[data-website-id]'); return s ? s.outerHTML : "NO TAG"; }), "umami?", await page.evaluate(() => typeof window.umami));
}
await b.close();
