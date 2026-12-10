// Live preview: serves launcher/ with the real config.js (tools/build --config)
// and screenshots a service's browse screen with real titles, scores and trailer.
//   node tests/live-preview.mjs <out-dir> [tile index, default 0 = Netflix]
import { readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const launcher = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "launcher");
const out = process.argv[2];
const tile = Number(process.argv[3] || 0);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".woff2": "font/woff2" };
const web = http.createServer((req, res) => {
  const file = path.join(launcher, decodeURIComponent(req.url.split("?")[0]) === "/" ? "index.html" : decodeURIComponent(req.url.split("?")[0]));
  let body;
  try { body = readFileSync(file); } catch { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
  res.end(body);
});
await new Promise((r) => web.listen(0, "127.0.0.1", r));
const browser = await puppeteer.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"], defaultViewport: { width: 1920, height: 1080 },
});
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
await page.goto(`http://127.0.0.1:${web.address().port}/`, { waitUntil: "load" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < tile; i++) await page.keyboard.press("ArrowRight");
await page.keyboard.press("Enter");
await page.waitForSelector(".shelf:nth-child(1) .card", { timeout: 15000 });
await sleep(1500);
await page.screenshot({ path: path.join(out, "live-browse.png") });
await sleep(6000); // trailer starts after ~1s, fades in once loaded
await page.screenshot({ path: path.join(out, "live-trailer.png") });
const info = await page.evaluate(() => ({
  title: document.querySelector("#facts-title").textContent,
  scores: ["#score-rt-critic", "#score-rt-audience", "#score-imdb", "#score-metacritic", "#score-stars"].map((s) => document.querySelector(s).textContent),
  rows: [...document.querySelectorAll(".shelf")].map((s) => [s.querySelector(".shelf-name").textContent, s.querySelectorAll(".card").length]),
  trailer: document.querySelector("#stage-trailer iframe")?.src || null,
}));
console.log(JSON.stringify(info, null, 2));
console.log("errors:", errors);
await browser.close(); web.close();
