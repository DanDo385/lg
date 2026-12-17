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
const testConfig = `window.HOME_KEYS = {tmdb: "search-test", mdblist: ""};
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
  // Scores from the old 1-5 star version, which the 1-10 scale resets.
  await page.evaluateOnNewDocument(() => {
    if (localStorage.getItem("home.ratings.scale")) return;
    localStorage.setItem("home.ratings", JSON.stringify({ v: { "movie:1": { key: "movie:1", stars: 4 } }, exp: 0 }));
    localStorage.setItem("home.ratings.outbox", JSON.stringify({ v: [{ key: "movie:1", stars: 4 }], exp: 0 }));
  });
  await page.goto(base, { waitUntil: "load" });
  check("old 1-5 star scores are reset", (await page.evaluate(() => window.Home.ratings.all().length + window.Home.ratings.pending())) === 0);

  const press = async (key, n = 1) => { for (let i = 0; i < n; i++) await page.keyboard.press(key); await sleep(60); };
  const holdOk = async () => { await page.keyboard.down("Enter"); await sleep(800); await page.keyboard.up("Enter"); await sleep(60); };
  const text = (sel) => page.$eval(sel, (n) => n.textContent.trim());
  const visible = (sel) => page.$eval(sel, (n) => !n.hidden && n.offsetParent !== null);
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };

  // ---- home ----
  const tiles = await page.$$eval("#grid .tile", (ns) => ns.map((n) => n.getAttribute("aria-label")));
  check("home shows exactly the seven apps in order",
    JSON.stringify(tiles) === JSON.stringify(["Netflix", "YouTube", "Prime Video", "HBO Max", "Paramount+", "Apple TV", "Peacock"]), tiles.join(", "));
  const mid = (sel, all) => page.$$eval(sel, (ns, all) => (all ? ns : ns.slice(0, 1)).map((n) => { const b = n.getBoundingClientRect(); return Math.round(b.left + b.width / 2); }), all);
  const centers = [...(await mid(".clock")), ...(await mid(".date")), ...(await mid("#focused-name")), ...(await mid("#utilities"))];
  const tileRows = await page.$$eval("#grid .tile", (ns) => {
    const by = {}; // centers, so the focused tile's zoom doesn't count
    ns.forEach((n) => { const b = n.getBoundingClientRect(); const y = Math.round((b.top + b.bottom) / 2); (by[y] = by[y] || []).push((b.left + b.right) / 2); });
    return Object.values(by).map((r) => Math.round((Math.min(...r) + Math.max(...r)) / 2));
  });
  check("clock, both rows of apps and Settings are centered on the left side",
    tileRows.length === 2 && [...centers, ...tileRows].every((c) => Math.abs(c - 624) <= 2), JSON.stringify({ centers, tileRows }));
  check("Netflix has focus at start", (await text("#focused-name")) === "Netflix");
  check("clock shows a time", /^\d{1,2}:\d{2}$/.test(await text("#time")));
  check("app tiles are 230px (20% larger)", (await page.$eval(".tile", (n) => n.offsetWidth)) === 230);
  const homeBox = await page.$eval("#home-main", (n) => n.getBoundingClientRect().width);
  const picksBox = await page.$eval("#picks", (n) => n.getBoundingClientRect().left);
  check("apps take the left 65%, picks the right 35%", homeBox === 1248 && picksBox === 1248, `${homeBox} / ${picksBox}`);
  await page.waitForFunction(() => document.querySelectorAll("#picks-list .pick").length > 0);
  const picks = await page.$$eval("#picks-list .pick", (ns) => ns.map((n) => [n.querySelector(".pick-title").textContent, n.querySelector(".pick-service").textContent]));
  check("top picks list titles with their service", picks.length >= 5 && picks.every(([t, s]) => t && s), JSON.stringify(picks.slice(0, 3)));
  await shot("1-home");

  // Search uses TMDB independently of MDBList. Exercise the real search and
  // provider mapping against fixed responses rather than changing catalogs.
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.hostname === "www.youtube-nocookie.com" && url.pathname === "/embed/station0019") {
      req.respond({ status: 200, contentType: "text/html", body: "<title>Trailer player fixture</title>" }); return;
    }
    if (url.hostname === "image.tmdb.org" && url.pathname.endsWith("/fixture.jpg")) {
      req.respond({ status: 204 }); return;
    }
    if (url.hostname !== "api.themoviedb.org") { req.continue(); return; }
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization" };
    const movie = { id: 71, media_type: "movie", title: "Station 19", release_date: "2010-01-01" };
    const series = { id: 71, media_type: "tv", name: "Station 19", first_air_date: "2018-01-01" };
    const data = url.pathname.endsWith("/search/multi") ?
      { total_pages: 2, results: url.searchParams.get("query") !== "Station 19" ? [] :
        url.searchParams.get("page") === "1" ? [movie, { media_type: "person", id: 3 }, series] :
        [{ ...movie, id: 72 }, { ...movie, id: 73, title: "Rental movie" },
         { ...series, id: 74, name: "Purchase series" }, { ...movie, id: 75, title: "Store movie" },
         { ...series, id: 76, name: "Channel series" }] } :
      url.pathname.endsWith("/recommendations") ? { results: [
        { ...movie, id: 77, title: "Another movie", backdrop_path: "/fixture.jpg" },
        { ...movie, id: 72, title: "Rent only", backdrop_path: "/fixture.jpg" },
      ] } :
      url.pathname.endsWith("/videos") ? { results: url.pathname.startsWith("/3/movie/71/") ?
        [{ site: "YouTube", type: "Trailer", official: true, key: "station0019" }] : [] } :
      { results: { US: url.pathname.includes("/72/") ? { rent: [{ provider_id: 8 }] } :
        url.pathname.includes("/73/") ? { rent: [{ provider_id: 10 }] } :
        url.pathname.includes("/74/") ? { buy: [{ provider_id: 10 }] } :
        url.pathname.includes("/75/") ? { rent: [{ provider_id: 10 }], buy: [{ provider_id: 10 }] } :
        url.pathname.includes("/76/") ? { flatrate: [{ provider_id: 528, provider_name: "AMC+ Amazon Channel" }] } :
        { flatrate: (url.pathname.includes("/tv/") ? [386] : [8, 197]).map(provider_id => ({ provider_id })) } } };
    req.respond({ status: 200, contentType: "application/json", headers, body: JSON.stringify(data) });
  });
  await press("ArrowUp");
  check("Up reaches the top-left search icon without overlapping the clock", await page.$eval("#open-search", n => {
    const b = n.getBoundingClientRect(), clock = document.querySelector(".clock").getBoundingClientRect();
    return n.classList.contains("is-focused") && n.getAttribute("aria-label").includes("Search") &&
      b.top <= clock.top + 2 && b.right < clock.left && !!n.querySelector("svg");
  }));
  await press("Enter");
  await page.keyboard.type("Station 190");
  await press("Backspace");
  await press("Enter");
  await page.waitForSelector(".search-match button:focus");
  check("search finds both formats and maps all matching services (including BritBox)",
    (await page.$$eval(".search-match", ns => ns.map(n => [...n.querySelectorAll("strong, span, button")]
      .map(el => el.textContent).join("/")).join("|"))) ===
      "Station 19/Movie · 2010/Netflix/Prime Video|Station 19/Series · 2018/Peacock");
  await press("ArrowRight");
  await press("Enter");
  await page.waitForFrame(frame => frame.url().startsWith("https://www.youtube-nocookie.com/embed/station0019"));
  await page.waitForSelector("#title-related button");
  check("search previews the selected movie on the chosen service without marking it watched",
    await text("#title-stage .facts-service") === "Prime Video" && await text("#title-stage .facts-title") === "Station 19" &&
    !(await page.evaluate(() => Home.store.get("home.watching") || Home.store.get("home.history"))));
  check("trailer is left of visible critic scores and service-specific related titles", await page.evaluate(() => {
    const box = s => document.querySelector(s).getBoundingClientRect();
    const right = box("#title-stage iframe").right, scores = box("#title-stage .scores"), related = box("#title-related button");
    return scores.left > right && scores.height > 0 && related.left >= scores.left && related.top >= scores.bottom &&
      related.bottom <= 1080 && document.querySelectorAll("#title-related button").length === 1;
  }));
  await shot("1a-title-preview");
  await press("ArrowRight");
  await press("Enter");
  check("selecting a related title changes the preview, not the service", await text("#title-stage .facts-title") === "Another movie" &&
    await text("#title-stage .facts-service") === "Prime Video");
  await press("Escape");
  await page.waitForSelector("#title-related button:focus");
  await press("ArrowLeft");
  await press("Enter");
  check("only the explicit Open action launches the service", (await text("#status")).includes("opens Prime Video") &&
    await page.evaluate(() => Home.store.get("home.watching").title.id === 71));
  await press("Escape");
  check("Back restores the search query and selected provider", await page.$eval("#search-query", el => el.value) === "Station 19" &&
    await page.evaluate(() => document.activeElement.textContent) === "Prime Video");
  await page.click(".search-match:nth-child(2) .search-title");
  await page.waitForFunction(() => document.querySelector("#title-related-note").textContent.startsWith("No similar"));
  check("clicking a series title previews its own service even without a trailer or similar titles",
    await text("#title-stage .facts-service") === "Peacock" && (await text("#title-stage .facts-meta")).includes("Series") &&
    !(await page.$("#title-stage iframe")) && await visible("#title-watch"));
  await press("Escape");
  await press("ArrowUp");
  await press("ArrowDown", 2);
  await press("Enter");
  await page.waitForFunction(() => document.getElementById("search-note").textContent.startsWith("Choose"));
  check("Amazon rentals, purchases and channels appear once; other services' rentals stay out",
    (await page.$$eval(".search-match", ns => ns.slice(2).map(n =>
      [n.querySelector(".search-title").textContent, n.querySelector(".search-services").textContent].join(":")).join("|"))) ===
      "Rental movie:Prime Video · Rent|Purchase series:Prime Video · Buy|Store movie:Prime Video · Rent or buy|Channel series:Prime Video · Add-on channel" &&
    !(await visible("#search-more")));
  await shot("1a-search");
  await press("Escape");
  await page.click("#open-search");
  check("clicking the magnifier opens search for typing", await page.$eval("#search-query", n => n === document.activeElement));
  await press("Escape");
  await press("ArrowDown");

  // ---- top picks: scroll, preview, score ----
  await press("ArrowRight", 4);
  check("Right past the last tile in a row enters the picks", await page.$eval("#picks-list .pick", (n) => n.classList.contains("is-focused")));
  check("the app tile loses its highlight", (await page.$$(".tile.is-focused")).length === 0);
  check("the picks say how to score", (await text("#picks-hint")) === "Hold OK to score, Up for other lists");
  await sleep(700);
  check("no preview before a couple of seconds", !(await visible("#home-preview")) && (await visible("#home-main")));
  await sleep(1800);
  check("resting on a pick opens its preview on the left", (await visible("#home-preview")) && !(await visible("#home-main")));
  check("preview names the pick", (await text("#home-preview .facts-title")) === picks[0][0]);
  check("preview says which service it's on", (await text("#home-preview .facts-service")).startsWith(picks[0][1]), JSON.stringify([await text("#home-preview .facts-service"), picks[0]]));
  await sleep(400);
  const pScores = await Promise.all(["rtCritic", "rtAudience", "imdb", "metacritic"].map((k) => text(`#home-preview [data-score="${k}"]`)));
  check("preview lists RT critics, RT audience, IMDb, Metacritic", pScores.every((v) => v && v !== "…"), pScores.join(" | "));
  check("preview stays inside the left 65%", await page.$eval("#home-preview", (n) => n.getBoundingClientRect().right <= 1248));
  check("preview shows scores and the description together, no toggle", (await visible("#home-preview .scores")) &&
    (await visible("#home-preview .facts-overview")) && !(await visible("#home-preview .facts-tabs")));
  check("the description fits above the hint", await page.$eval("#home-preview", (n) => {
    const o = n.querySelector(".facts-overview").getBoundingClientRect(), h = n.querySelector(".facts-hint").getBoundingClientRect();
    return o.bottom <= h.top && h.bottom <= 1080; }));
  await shot("1b-preview");
  // When a pick's trailer ends: 3 s on the backdrop, fade out, next pick, fade in.
  const ending = await text("#home-preview .facts-title");
  await page.evaluate(() => {
    const stage = document.querySelector("#home-preview .stage-trailer");
    stage.textContent = "";
    const f = document.createElement("iframe");
    f.srcdoc = '<script>parent.postMessage("lg-home:trailer-ended", "*")</' + 'script>';
    stage.appendChild(f);
  });
  await sleep(500);
  check("a finished trailer fades to the backdrop", await page.$eval("#home-preview .stage-trailer iframe", (n) => n.classList.contains("is-ending")));
  await sleep(2000);
  check("it waits about 3 seconds before moving on", (await text("#home-preview .facts-title")) === ending &&
    !(await page.$eval("#home-preview", (n) => n.classList.contains("is-fading"))));
  await sleep(800);
  check("then the preview fades out", await page.$eval("#home-preview", (n) => n.classList.contains("is-fading")));
  await sleep(1000);
  check("and moves on to the next pick, fading back in", (await text("#home-preview .facts-title")) === picks[1][0] &&
    (await page.$eval("#picks-list .pick:nth-child(2)", (n) => n.classList.contains("is-focused"))) &&
    !(await page.$eval("#home-preview", (n) => n.classList.contains("is-fading"))));
  await press("ArrowUp");
  check("Up goes back to the first pick", (await text("#home-preview .facts-title")) === picks[0][0]);
  await press("ArrowDown");
  check("Down scrolls the picks and the preview follows", (await text("#home-preview .facts-title")) === picks[1][0] &&
    (await page.$eval("#picks-list .pick:nth-child(2)", (n) => n.classList.contains("is-focused"))));
  await press("ArrowDown", 7);
  const shift = await page.$eval("#picks-list", (n) => n.style.transform);
  check("the list scrolls to keep the focused pick in view", /translateY\(-\d+px\)/.test(shift), shift);
  await press("ArrowUp", 7);
  const scored = await text("#home-preview .facts-title");
  await holdOk();
  check("holding OK on a pick opens the score sheet", (await text("#rate-question")) === `Score ${scored}`);
  await press("9");
  check("number keys pick a whole score", (await text("#rate-label")).startsWith("9/10"));
  await press("ArrowLeft");
  check("Left lowers it half a point", (await text("#rate-label")).startsWith("8.5/10"));
  await shot("1d-score");
  await press("Enter");
  await sleep(300);
  check("the score is kept as 8.5 of 10", (await page.evaluate((t) => window.Home.ratings.all().find((r) => r.title === t).score, scored)) === 8.5);
  check("saving says the picks update next time", (await text("#status")) === `Saved 8.5/10 for ${scored}. Your picks update next time.`);
  check("the status sits at the top of the left side", await page.$eval("#status", (n) => {
    const r = n.getBoundingClientRect(); return r.top < 200 && r.right <= 1248; }));
  check("the list stays put, the pick shows your score", (await text("#picks-list .pick.is-focused .pick-title")) === scored &&
    (await text("#picks-list .pick.is-focused .pick-score")) === "8.5/10");
  check("the preview shows your score", (await text('#home-preview [data-score="yours"]')) === "8.5/10");
  await shot("1d2-scored");
  await press("ArrowDown");
  // A number key on a pick opens the sheet already set to that score.
  const second = await text("#home-preview .facts-title");
  await press("3");
  check("a number key on a pick opens the sheet at that score", (await text("#rate-question")) === `Score ${second}` &&
    (await text("#rate-label")).startsWith("3/10"));
  await press("Escape");
  await sleep(200);
  check("Back cancels without saving", !(await page.evaluate((t) => window.Home.ratings.all().some((r) => r.title === t), second)));
  // Titles that come in after a score are tagged "New".
  const change = await page.evaluate(() => {
    const h = window.Home.router.screen;
    const cur = h.picks.map((p) => ({ title: p.title, app: p.app }));
    const fresh = { title: Object.assign({}, cur[0].title, { key: "movie:424242", title: "A fresh pick" }), app: cur[0].app };
    const r = h.setPicks([fresh].concat(cur.slice(1)), true);
    return { added: r.added.map((t) => t.title), tags: document.querySelectorAll("#picks-list .pick-new").length };
  });
  check("new suggestions get a New tag", change.added.join() === "A fresh pick" && change.tags === 1, JSON.stringify(change));
  await shot("1e-new-pick");

  // ---- the lists on the right: For you, Trending, Critics ----
  const at = await page.evaluate(() => window.Home.router.screen.pick);
  await press("ArrowUp", at + 1);
  check("Up from the first pick reaches the list switcher", await page.$eval("#picks-tabs", (n) => n.classList.contains("is-focused")) &&
    (await page.$$("#picks-list .pick.is-focused")).length === 0);
  const tabs = await page.$$eval(".picks-tab", (ns) => ns.map((n) => n.textContent + (n.classList.contains("is-on") ? "*" : "")));
  check("three lists, For you chosen", tabs.join() === "For you*,Trending,Critics", tabs.join());
  check("the heading names the list", (await text("#picks-head")) === "We think you'd like");
  const loaded = () => page.waitForFunction(() => window.Home.router.screen.picks.length > 0);
  await press("ArrowRight");
  await loaded();
  check("Right switches to Trending everywhere", (await text("#picks-head")) === "Trending everywhere" &&
    (await text(".picks-tab.is-on")) === "Trending");
  check("trending leaves out titles you've scored", !(await page.$$eval(".pick-title", (ns, t) => ns.some((n) => n.textContent === t), scored)));
  await press("ArrowRight");
  await loaded();
  const crit = await page.evaluate(() => window.Home.router.screen.picks.map((p) => p.title.critics));
  check("then Critics' favorites, best reviewed first", (await text("#picks-head")) === "Critics' favorites" &&
    crit.length > 3 && crit.every((c, i) => i === 0 || c <= crit[i - 1]), crit.join());
  check("the list you chose is remembered", (await page.evaluate(() => localStorage.getItem("home.list"))).includes("critics"));
  await press("ArrowDown");
  await sleep(2700);
  check("a critics' pick previews with its critics' score", (await text("#home-preview .facts-service")).includes("% with critics"),
    await text("#home-preview .facts-service"));
  await shot("1f-critics");
  await press("ArrowUp");
  check("Up closes the preview on the way to the lists", !(await visible("#home-preview")));
  await press("ArrowLeft", 2);
  await loaded();
  check("Left goes back to For you", (await text("#picks-head")) === "We think you'd like");
  await press("ArrowDown");
  await page.evaluate(() => window.Home.router.screen.loadPicks());
  await press("ArrowLeft");
  // Coming back to the home screen recalculates the picks with the new score.
  await press("ArrowLeft", 3); // from HBO Max, the end of the first row, back to Netflix
  await press("Enter");
  await page.waitForFunction(() => !document.getElementById("browse").hidden);
  await press("Escape");
  await page.waitForFunction((t) => ![...document.querySelectorAll(".pick-title")].some((n) => n.textContent === t), {}, scored);
  check("next time home opens, the picks are recalculated and the scored title is gone", (await page.$$("#picks-list .pick-score")).length === 0);
  await press("ArrowRight", 2);
  check("back on the apps with the preview closed", (await visible("#home-main")) && !(await visible("#home-preview")) &&
    (await text("#focused-name")) === "Prime Video");
  await press("ArrowLeft", 2);

  await press("ArrowRight");
  check("Right moves to YouTube", (await text("#focused-name")) === "YouTube");
  await press("Enter");
  check("OK on YouTube opens it directly (no browse screen)",
    (await text("#status")).includes("opens YouTube") && !(await visible("#browse")));
  await press("ArrowDown", 2);
  check("Down reaches Settings", (await page.$eval(".utility", (n) => n.classList.contains("is-focused"))));
  await press("ArrowUp", 2);
  await press("ArrowLeft");

  // ---- browse ----
  await press("Enter");
  await sleep(300);
  check("OK on Netflix opens its browse screen", await visible("#browse"));
  check("browse screen names the service", (await text("#browse .facts-service")) === "Netflix");
  check("the year, Series or Movie, then the genre", /^\d{4}, (Series|Movie), [A-Z]/.test(await text("#browse .facts-meta")), await text("#browse .facts-meta"));
  const shelfNames = await page.$$eval(".shelf:not([hidden]) .shelf-name", (ns) => ns.map((n) => n.textContent));
  check("rows in order, with the empty Continue watching row left out", JSON.stringify(shelfNames) === JSON.stringify(["New and trending", "We think you'd like"]), shelfNames.join(", "));
  check("first row filled", (await page.$$eval(".shelf:nth-child(1) .card", (ns) => ns.length)) === 10);
  check("first title focused and named in the panel", (await text("#browse .facts-title")) === "Sample title 1");
  await sleep(400);
  const scores = await Promise.all(['#browse [data-score="rtCritic"]', '#browse [data-score="rtAudience"]', '#browse [data-score="imdb"]', '#browse [data-score="metacritic"]'].map(text));
  check("panel shows RT critics, RT audience, IMDb, Metacritic", scores.every((s) => s && s !== "…"), scores.join(" | "));
  check("panel shows stars", /^\d\.\d$/.test(await text('#browse [data-score="stars"]')));
  check("panel shows not scored yet", (await text('#browse [data-score="yours"]')) === "Not scored");
  check("title cards are 375px wide (25% larger)", (await page.$eval(".card", (n) => n.offsetWidth)) === 375);
  await shot("2-browse");

  // ---- Scores | About tabs ----
  const view = () => page.$eval("#browse .facts", (n) => n.dataset.view);
  check("panel starts on Scores, description hidden", (await view()) === "scores" && !(await visible("#browse .facts-overview")));
  await press("ArrowUp");
  check("Up from the top row focuses the tabs", await page.$eval("#browse .facts-tabs", (n) => n.classList.contains("is-focused")));
  await press("ArrowRight");
  check("Right switches to About", (await view()) === "about" && !(await visible("#browse .scores")));
  const about = await page.$eval("#browse .facts-overview", (n) => ({ text: n.textContent, shown: n.clientHeight, full: n.scrollHeight }));
  check("About shows the whole description", about.text.length > 0 && about.full <= about.shown + 1, JSON.stringify(about));
  check("panel content fits (nothing cut off)", await page.$eval("#browse .facts", (n) => n.scrollHeight <= n.clientHeight));
  await shot("2b-about");
  await press("ArrowDown");
  check("Down returns to the same title", !(await page.$eval("#browse .facts-tabs", (n) => n.classList.contains("is-focused"))) &&
    (await text("#browse .facts-title")) === "Sample title 1");
  await press("ArrowUp");
  await press("ArrowLeft");
  check("Left switches back to Scores", (await view()) === "scores" && (await visible("#browse .scores")));
  await press("ArrowDown");
  check("Scores view fits (nothing cut off)", await page.$eval("#browse .facts", (n) => n.scrollHeight <= n.clientHeight));

  await press("ArrowRight", 2);
  check("Right moves along the row", (await text("#browse .facts-title")) === "Sample title 3");
  await press("ArrowDown");
  check("Down goes straight to We think you'd like",
    (await page.$eval(".shelf:nth-child(3) .card.is-focused", () => true).catch(() => false)));

  // Left alone, trailers keep playing: the next title to the right after each one.
  const cardsIn3 = await page.$$eval(".shelf:nth-child(3) .card-name", (ns) => ns.map((n) => n.textContent));
  const resting = await text("#browse .facts-title");
  await sleep(2500);
  check("a title without a trailer stays put for a while", (await text("#browse .facts-title")) === resting);
  await sleep(4000); // 3 s waiting for a trailer, then 3 s on the artwork
  const movedTo = await text("#browse .facts-title");
  check("then it moves right to the next title", movedTo === cardsIn3[cardsIn3.indexOf(resting) + 1], `${resting} -> ${movedTo}`);
  await page.evaluate(() => {
    const stage = document.querySelector("#browse-stage .stage-trailer");
    stage.textContent = "";
    const f = document.createElement("iframe");
    f.srcdoc = '<script>parent.postMessage("lg-home:trailer-ended", "*")</' + 'script>';
    stage.appendChild(f);
  });
  await sleep(1200);
  check("when a trailer ends it moves right, to the next trailer",
    (await text("#browse .facts-title")) === cardsIn3[cardsIn3.indexOf(movedTo) + 1]);
  await press("ArrowLeft", 2);
  check("Left goes back along the row", (await text("#browse .facts-title")) === resting);

  // ---- score while browsing (hold OK) ----
  const before = await text("#browse .facts-title");
  await holdOk();
  check("holding OK opens the score sheet", await visible("#rate"));
  check("sheet names the title", (await text("#rate-question")) === `Score ${before}`);
  await press("ArrowRight");
  check("Right raises the score by half a point", (await text("#rate-label")).startsWith("6.5/10"));
  check("6.5 fills six boxes and half the seventh", await page.$$eval("#rate-scale .rate-step", (ns) =>
    ns.filter((n) => n.classList.contains("is-on")).length === 6 && ns[6].classList.contains("is-half") && ns[6].classList.contains("is-picked")));
  await press("ArrowRight");
  check("Right again reaches 7", (await text("#rate-label")).startsWith("7/10: Good"));
  await press("ArrowRight");
  check("and then 7.5", (await text("#rate-label")).startsWith("7.5/10: Good"));
  await shot("3-score");
  await press("Enter");
  check("OK saves and closes the sheet", !(await visible("#rate")));
  check("panel shows your half-point score", (await text('#browse [data-score="yours"]')) === "7.5/10");
  check("browse screen still there after scoring", await visible("#browse"));

  // ---- after watching ----
  await press("ArrowUp");
  await press("Enter"); // short press: opens the service
  check("short OK opens the service, not the sheet", !(await visible("#rate")) && (await text("#status")).includes("Netflix"));
  const watchedTitle = await text("#browse .facts-title");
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
  check("Continue watching appears, listing the title opened", (await visible(".shelf:nth-child(2)")) &&
    (await page.$$eval(".shelf:nth-child(2) .card-name", (ns) => ns.map((n) => n.textContent))).includes(watchedTitle));

  // ---- ratings reach SQLite through the service ----
  await page.evaluate(() => window.Home.ratings.rate(
    { type: "movie", id: 27205, title: "Inception", year: "2010", genres: [28, 878] }, 9, "after-watching", "netflix"));
  await page.waitForFunction(() => window.Home.ratings.pending() === 0, { timeout: 7000 });
  const rows = await (await fetch(`http://127.0.0.1:${ratingsPort}/ratings`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json();
  check("a real title's score is stored by the ratings service",
    rows.ratings.length === 1 && rows.ratings[0].title === "Inception" && rows.ratings[0].score === 9, JSON.stringify(rows));
  check("nothing left in the outbox", (await page.evaluate(() => window.Home.ratings.pending())) === 0);

  // A TV that came back from being off with its clock years early: the home screen says so.
  const late = await browser.newPage();
  await late.evaluateOnNewDocument(() => { const now = Date.now; Date.now = () => now() - 730 * 864e5; });
  await late.goto(base, { waitUntil: "load" });
  await late.waitForFunction(() => !document.getElementById("status").hidden, { timeout: 7000 });
  const notice = await late.$eval("#status", (n) => {
    const b = n.getBoundingClientRect();
    return { text: n.textContent, left: b.left, right: b.right, height: b.height };
  });
  check("a wrong TV clock is explained in one line above the clock",
    notice.text.includes("Clock is wrong, so trailers can't load") && notice.left >= 0 && notice.right <= 1248 && notice.height < 100,
    JSON.stringify(notice));
  if (shots) await late.screenshot({ path: path.join(shots, "9-wrong-clock.png") });
  await late.close();

  // A service whose rows can't be loaded (TMDB down or rate-limited, or the TV's clock
  // wrong) still opens: each failed row offers "Open <service>".
  const offline = await browser.newPage();
  await offline.setRequestInterception(true);
  // Both keys set, so the screen asks the real APIs instead of showing sample titles; they fail.
  offline.on("request", (req) => {
    const url = new URL(req.url());
    if (url.pathname === "/config.js") {
      req.respond({ status: 200, contentType: "text/javascript",
        body: `window.HOME_KEYS = {tmdb: "failing", mdblist: "failing"};` }); return;
    }
    if (url.hostname === "api.themoviedb.org" || url.hostname === "api.mdblist.com") {
      req.respond({ status: 500, contentType: "application/json", body: "{}" }); return;
    }
    req.continue();
  });
  await offline.goto(base, { waitUntil: "load" });
  await offline.waitForFunction(() => document.getElementById("focused-name")?.textContent === "Netflix");
  await offline.keyboard.press("Enter");
  await offline.waitForFunction(() => document.querySelector("#browse .shelf-note .utility")?.classList.contains("is-focused"), { timeout: 7000 });
  const opener = await offline.$eval("#browse .shelf-note .utility", (n) => n.textContent + " | " + n.parentNode.textContent);
  check("rows that can't load offer an Open button that has focus",
    opener.startsWith("Open Netflix | Couldn't load this row: ") &&
    (await offline.$eval("#browse .facts-hint", (n) => n.textContent)) === "OK to open Netflix", opener);
  await sleep(400); // let the row's slide and the button's focus color settle
  if (shots) await offline.screenshot({ path: path.join(shots, "10-row-failed.png") });
  await offline.keyboard.press("Enter");
  await sleep(300);
  check("OK on it opens the service", (await offline.$eval("#status", (n) => n.hidden ? "" : n.textContent)).includes("Netflix"));
  await offline.close();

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
