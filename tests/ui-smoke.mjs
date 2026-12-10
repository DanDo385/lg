// UI smoke test: drives the home screen in Chrome with remote-control keys.
// Serves launcher/ over HTTP with a test config (no API keys, so built-in sample
// titles) and a real ratings service on a temporary database.
//
//   node tests/ui-smoke.mjs                 sample data
//   SHOTS=dir node tests/ui-smoke.mjs       also save screenshots to dir
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const launcher = path.join(repo, "launcher");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const TOKEN = "ui-smoke-token-0123456789";
const shots = process.env.SHOTS;

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${detail}`}`);
  if (!ok) failures++;
}

// ---------- ratings service on a temp DB ----------
const tmp = mkdtempSync(path.join(tmpdir(), "lg-home-smoke-"));
writeFileSync(path.join(tmp, "token"), TOKEN);
const ratingsPort = 18000 + Math.floor(Math.random() * 2000);
const ratings = spawn("python3", ["-I", path.join(repo, "server/ratings_server.py"),
  "--host", "127.0.0.1", "--port", String(ratingsPort), "--db", path.join(tmp, "ratings.db")],
  { env: { ...process.env, LG_HOME_TOKEN_FILE: path.join(tmp, "token") }, stdio: ["ignore", "pipe", "inherit"] });
await new Promise((resolve, reject) => {
  ratings.stdout.on("data", (d) => { if (String(d).includes("serving")) resolve(); });
  ratings.on("exit", (code) => reject(new Error(`ratings service exited ${code}`)));
});

// ---------- static server for launcher/ with a test config.js ----------
const testConfig = `window.HOME_KEYS = {tmdb: "", mdblist: ""};
window.HOME_RATINGS = {url: "http://127.0.0.1:${ratingsPort}", token: "${TOKEN}"};`;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".woff2": "font/woff2" };
const web = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split("?")[0]);
  if (url === "/config.js") { res.writeHead(200, { "Content-Type": "text/javascript" }); res.end(testConfig); return; }
  const file = path.join(launcher, url === "/" ? "index.html" : url);
  if (!file.startsWith(launcher)) { res.writeHead(403); res.end(); return; }
  try {
    const body = readFileSync(file);
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => web.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${web.address().port}/`;

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--window-size=1920,1080", "--autoplay-policy=no-user-gesture-required"],
  defaultViewport: { width: 1920, height: 1080 },
});

const errors = [];
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(base, { waitUntil: "load" });

  const press = async (key, n = 1) => { for (let i = 0; i < n; i++) await page.keyboard.press(key); await sleep(60); };
  const holdOk = async () => { await page.keyboard.down("Enter"); await sleep(800); await page.keyboard.up("Enter"); await sleep(60); };
  const text = (sel) => page.$eval(sel, (n) => n.textContent.trim());
  const visible = (sel) => page.$eval(sel, (n) => !n.hidden && n.offsetParent !== null);
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };

  // ---- home ----
  const tiles = await page.$$eval("#grid .tile", (ns) => ns.map((n) => n.getAttribute("aria-label")));
  check("home shows exactly the six apps in order",
    JSON.stringify(tiles) === JSON.stringify(["Netflix", "YouTube", "Prime Video", "HBO Max", "Paramount+", "Apple TV"]), tiles.join(", "));
  check("Netflix has focus at start", (await text("#focused-name")) === "Netflix");
  check("clock shows a time", /^\d{1,2}:\d{2}$/.test(await text("#time")));
  await shot("1-home");

  await press("ArrowRight");
  check("Right moves to YouTube", (await text("#focused-name")) === "YouTube");
  await press("Enter");
  check("OK on YouTube opens it directly (no browse screen)",
    (await text("#status")).includes("opens YouTube") && !(await visible("#browse")));
  await press("ArrowDown");
  check("Down reaches Settings", (await page.$eval(".utility", (n) => n.classList.contains("is-focused"))));
  await press("ArrowUp");
  await press("ArrowLeft");

  // ---- browse ----
  await press("Enter");
  await sleep(300);
  check("OK on Netflix opens its browse screen", await visible("#browse"));
  check("browse screen names the service", (await text("#facts-service")) === "Netflix");
  const shelfNames = await page.$$eval(".shelf-name", (ns) => ns.map((n) => n.textContent));
  check("three rows in order", JSON.stringify(shelfNames) === JSON.stringify(["New and trending", "Continue watching", "We think you'd like"]), shelfNames.join(", "));
  check("first row filled", (await page.$$eval(".shelf:nth-child(1) .card", (ns) => ns.length)) === 10);
  check("empty Continue watching row explains itself",
    (await text(".shelf:nth-child(2) .shelf-note")).startsWith("Shows and movies you open from here"));
  check("first title focused and named in the panel", (await text("#facts-title")) === "Sample title 1");
  await sleep(400);
  const scores = await Promise.all(["#score-rt-critic", "#score-rt-audience", "#score-imdb", "#score-metacritic"].map(text));
  check("panel shows RT critics, RT audience, IMDb, Metacritic", scores.every((s) => s && s !== "…"), scores.join(" | "));
  check("panel shows stars", /^\d\.\d$/.test(await text("#score-stars")));
  check("panel shows not scored yet", (await text("#score-yours")) === "Not scored");
  check("title cards are 375px wide (25% larger)", (await page.$eval(".card", (n) => n.offsetWidth)) === 375);
  await shot("2-browse");

  // ---- Scores | About tabs ----
  const view = () => page.$eval("#facts", (n) => n.dataset.view);
  check("panel starts on Scores, description hidden", (await view()) === "scores" && !(await visible("#facts-overview")));
  await press("ArrowUp");
  check("Up from the top row focuses the tabs", await page.$eval("#facts-tabs", (n) => n.classList.contains("is-focused")));
  await press("ArrowRight");
  check("Right switches to About", (await view()) === "about" && !(await visible(".scores")));
  const about = await page.$eval("#facts-overview", (n) => ({ text: n.textContent, shown: n.clientHeight, full: n.scrollHeight }));
  check("About shows the whole description", about.text.length > 0 && about.full <= about.shown + 1, JSON.stringify(about));
  check("panel content fits (nothing cut off)", await page.$eval("#facts", (n) => n.scrollHeight <= n.clientHeight));
  await shot("2b-about");
  await press("ArrowDown");
  check("Down returns to the same title", !(await page.$eval("#facts-tabs", (n) => n.classList.contains("is-focused"))) &&
    (await text("#facts-title")) === "Sample title 1");
  await press("ArrowUp");
  await press("ArrowLeft");
  check("Left switches back to Scores", (await view()) === "scores" && (await visible(".scores")));
  await press("ArrowDown");
  check("Scores view fits (nothing cut off)", await page.$eval("#facts", (n) => n.scrollHeight <= n.clientHeight));

  await press("ArrowRight", 2);
  check("Right moves along the row", (await text("#facts-title")) === "Sample title 3");
  await press("ArrowDown");
  check("Down skips the empty row to We think you'd like",
    (await page.$eval(".shelf:nth-child(3) .card.is-focused", () => true).catch(() => false)));

  // ---- score while browsing (hold OK) ----
  const before = await text("#facts-title");
  await holdOk();
  check("holding OK opens the score sheet", await visible("#rate"));
  check("sheet names the title", (await text("#rate-question")) === `Score ${before}`);
  await press("ArrowRight");
  check("Right raises the score", (await text("#rate-label")).startsWith("4 stars"));
  await shot("3-score");
  await press("Enter");
  check("OK saves and closes the sheet", !(await visible("#rate")));
  check("panel shows your score", (await text("#score-yours")).endsWith("4/5"));
  check("browse screen still there after scoring", await visible("#browse"));

  // ---- after watching ----
  await press("ArrowUp");
  await press("Enter"); // short press: opens the service
  check("short OK opens the service, not the sheet", !(await visible("#rate")) && (await text("#status")).includes("Netflix"));
  const watchedTitle = await text("#facts-title");
  await page.evaluate(() => { window.Home.WATCHED_MIN_MS = 0; window.Home.checkWatched(); });
  check("coming back asks how it was", (await text("#rate-question")) === `How was ${watchedTitle}?`);
  await press("Escape");
  check("Back skips without saving", !(await visible("#rate")) &&
    (await page.evaluate((t) => !window.Home.ratings.all().some((r) => r.title === t), watchedTitle)));
  await page.evaluate(() => { window.Home.WATCHED_MIN_MS = 10 * 60 * 1000; });

  // ---- Back to home; reopening shows Continue watching ----
  await press("Escape");
  check("Back returns home", await visible("#home") && !(await visible("#browse")));
  await press("Enter");
  await sleep(300);
  check("Continue watching lists the title opened", (await page.$$eval(".shelf:nth-child(2) .card-name", (ns) => ns.map((n) => n.textContent))).includes(watchedTitle));

  // ---- ratings reach SQLite through the service ----
  await page.evaluate(() => window.Home.ratings.rate(
    { type: "movie", id: 27205, title: "Inception", year: "2010", genres: [28, 878] }, 5, "after-watching", "netflix"));
  await sleep(800);
  const rows = await (await fetch(`http://127.0.0.1:${ratingsPort}/ratings`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json();
  check("a real title's score is stored by the ratings service",
    rows.ratings.length === 1 && rows.ratings[0].title === "Inception" && rows.ratings[0].stars === 5, JSON.stringify(rows));
  check("nothing left in the outbox", (await page.evaluate(() => window.Home.ratings.pending())) === 0);

  check("no script errors", errors.length === 0, errors.join(" / "));
} finally {
  await browser.close();
  web.close();
  ratings.kill();
  rmSync(tmp, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
