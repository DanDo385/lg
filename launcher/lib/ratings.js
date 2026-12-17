// Your scores (1-10 in half points: 7, 7.5, 8 ...). Saved on the TV first, then sent to the ratings
// service on the Mac (server/ratings_server.py, SQLite). Scores made while the
// Mac is unreachable wait in an outbox and go out on the next sync.
(function () {
  "use strict";
  var Home = window.Home;
  var cfg = window.HOME_RATINGS || {};
  var MIRROR_KEY = "home.ratings";   // key -> rating, what the screens read
  var OUTBOX_KEY = "home.ratings.outbox";
  var SCALE_KEY = "home.ratings.scale";
  var SCALE = 10;
  var flushing = null;

  // The first version scored 1-5 stars. Moving to 1-10 started everyone over:
  // drop the old scores, anything still queued, and recommendations built on them.
  if (Home.store.get(SCALE_KEY) !== SCALE) {
    try {
      Object.keys(localStorage).forEach(function (k) {
        if (k === MIRROR_KEY || k === OUTBOX_KEY || k.indexOf("home.rec.") === 0) localStorage.removeItem(k);
      });
    } catch (e) { /* storage off: nothing to reset */ }
    Home.store.set(SCALE_KEY, SCALE);
  }

  function mirror() { return Home.store.get(MIRROR_KEY) || {}; }
  function outbox() { return Home.store.get(OUTBOX_KEY) || []; }

  function request(method, path, body) {
    if (!cfg.url) return Promise.reject(new Error("no ratings service configured"));
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = ctrl && setTimeout(function () { ctrl.abort(); }, 6000);
    return fetch(cfg.url + path, {
      method: method,
      headers: { Authorization: "Bearer " + cfg.token, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl ? ctrl.signal : undefined,
    }).then(function (r) {
      clearTimeout(timer);
      return r.json().catch(function () { return {}; }).then(function (data) { return { status: r.status, data: data }; });
    }, function (err) { clearTimeout(timer); throw err; });
  }

  // Send queued scores in order. A score the service rejects as invalid (400)
  // is dropped; anything else (offline, 5xx, 401) stays queued.
  function flush() {
    if (flushing) return flushing;
    flushing = (function next() {
      var queue = outbox();
      if (!queue.length) return Promise.resolve(true);
      return request("POST", "/ratings", queue[0]).then(function (res) {
        if (res.status === 200 || res.status === 400) {
          Home.store.set(OUTBOX_KEY, outbox().slice(1));
          return next();
        }
        return false;
      }, function () { return false; });
    })().then(function (ok) { flushing = null; return ok; });
    return flushing;
  }

  // Push the outbox, then take the service's list as the truth, keeping any
  // local score that is newer or still queued.
  function sync() {
    return flush().then(function () {
      return request("GET", "/ratings").then(function (res) {
        if (res.status !== 200 || !res.data.ratings) return false;
        var local = mirror();
        var merged = {};
        res.data.ratings.forEach(function (r) { merged[r.key] = r; });
        Object.keys(local).forEach(function (k) {
          if (!merged[k] || local[k].ratedAt > merged[k].ratedAt) merged[k] = local[k];
        });
        Home.store.set(MIRROR_KEY, merged);
        return true;
      }, function () { return false; });
    });
  }

  function rate(title, score, source, appId) {
    var entry = {
      key: title.type + ":" + title.id,
      type: title.type,
      id: title.id,
      title: title.title,
      year: title.year,
      appId: appId,
      score: score,
      source: source,
      genres: title.genres || [],
      ratedAt: Date.now(),
    };
    var m = mirror();
    m[entry.key] = entry;
    Home.store.set(MIRROR_KEY, m);
    // Sample titles (no keys) stay local: the service only takes real TMDB ids.
    if (typeof entry.id === "number") {
      Home.store.set(OUTBOX_KEY, outbox().concat([entry]));
      flush();
    }
    return entry;
  }

  // The TV's clock against the Mac's. A TV that came back from being off with its clock
  // years early fails the certificate check of every HTTPS site, so artwork, scores and
  // trailers don't load. Resolves true when the clocks are more than an hour apart, false
  // when they agree, and null when the Mac can't be asked (off or asleep).
  function clockWrong() {
    return request("GET", "/health").then(function (res) {
      if (res.status !== 200 || typeof res.data.now !== "number") return null;
      return Math.abs(res.data.now - Date.now()) > 60 * 60 * 1000;
    }, function () { return null; });
  }

  Home.ratings = {
    get: function (title) { return mirror()[title.type + ":" + title.id] || null; },
    all: function () { var m = mirror(); return Object.keys(m).map(function (k) { return m[k]; }); },
    pending: function () { return outbox().length; },
    rate: rate,
    SCALE: SCALE,
    sync: sync,
    clockWrong: clockWrong,
  };
})();
