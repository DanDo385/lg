// Titles, trailers and scores. TMDB supplies what is streaming on each service
// (US, subscription only), artwork and trailers; MDBList supplies the scores.
// Without keys (desktop preview, smoke tests) it serves built-in sample titles.
(function () {
  "use strict";
  var Home = window.Home;
  var keys = window.HOME_KEYS || {};
  var live = Boolean(keys.tmdb && keys.mdblist);

  var TMDB = "https://api.themoviedb.org/3";
  var IMG = "https://image.tmdb.org/t/p/";
  var HOUR = 3600 * 1000;
  var DAY = 24 * HOUR;
  var HISTORY_KEY = "home.history";

  function isoDaysAgo(days) {
    return new Date(Date.now() - days * DAY).toISOString().slice(0, 10);
  }

  function getJSON(url, headers) {
    return fetch(url, { headers: headers || {} }).then(function (r) {
      if (!r.ok) throw new Error(url.split("?")[0] + " answered " + r.status);
      return r.json();
    });
  }

  function tmdb(path, params) {
    var q = Object.keys(params || {}).map(function (k) {
      return encodeURIComponent(k) + "=" + encodeURIComponent(params[k]);
    }).join("&");
    return getJSON(TMDB + path + (q ? "?" + q : ""), { Authorization: "Bearer " + keys.tmdb });
  }

  function cached(key, ttl, load) {
    var hit = Home.store.get(key);
    if (hit) return Promise.resolve(hit);
    return load().then(function (value) {
      Home.store.set(key, value, ttl);
      return value;
    });
  }

  // TMDB result -> the one title shape the screens use.
  function toTitle(r, type) {
    var date = r.release_date || r.first_air_date || "";
    return {
      key: type + ":" + r.id,
      type: type,
      id: r.id,
      title: r.title || r.name,
      year: date.slice(0, 4),
      overview: r.overview || "",
      backdrop: r.backdrop_path ? IMG + "w780" + r.backdrop_path : "",
      backdropLarge: r.backdrop_path ? IMG + "w1280" + r.backdrop_path : "",
      stars: r.vote_count ? Math.round(r.vote_average * 5) / 10 : null, // 0-10 -> 0-5, one decimal
      genres: r.genre_ids || [],
    };
  }

  function interleave(a, b, limit) {
    var out = [];
    for (var i = 0; out.length < limit && (i < a.length || i < b.length); i++) {
      if (i < a.length) out.push(a[i]);
      if (i < b.length && out.length < limit) out.push(b[i]);
    }
    return out;
  }

  function discover(type, providers, extra) {
    var params = {
      watch_region: "US",
      with_watch_providers: providers.join("|"),
      with_watch_monetization_types: "flatrate",
      include_adult: "false",
      language: "en-US",
    };
    Object.keys(extra).forEach(function (k) { params[k] = extra[k]; });
    return tmdb("/discover/" + type, params).then(function (d) {
      return d.results.filter(function (r) { return r.backdrop_path; }).map(function (r) { return toTitle(r, type); });
    });
  }

  // ---------- rows ----------

  function newAndTrending(app) {
    if (!live) return Promise.resolve(Home.samples.slice(0, 10));
    return cached("home.new." + app.id, 6 * HOUR, function () {
      return Promise.all([
        discover("movie", app.providers, {
          sort_by: "popularity.desc",
          "primary_release_date.gte": isoDaysAgo(365),
          "vote_count.gte": 20,
        }),
        discover("tv", app.providers, {
          sort_by: "popularity.desc",
          "first_air_date.gte": isoDaysAgo(365), // series that premiered this past year
          "vote_count.gte": 20,
        }),
      ]).then(function (both) { return interleave(both[1], both[0], 20); });
    });
  }

  function continueWatching(app) {
    return Promise.resolve(history().filter(function (h) { return h.appId === app.id; }));
  }

  // Titles on this service in the genres you watch and score highest, best rated
  // first, minus anything you've opened or scored. With nothing to go on yet it
  // falls back to the service's best rated titles.
  function recommended(app) {
    if (!live) return Promise.resolve(Home.samples.slice(4, 12));
    var seen = {};
    var counts = { movie: {}, tv: {} };
    function weigh(t, w) {
      (t.genres || []).forEach(function (g) { counts[t.type][g] = (counts[t.type][g] || 0) + w; });
    }
    // Opening a title counts a little; your scores count more, and low scores count against.
    history().forEach(function (h) { seen[h.key] = true; weigh(h, 1); });
    Home.ratings.all().forEach(function (r) {
      seen[r.key] = true;
      weigh(r, r.stars >= 4 ? 3 : r.stars === 3 ? 1 : -2);
    });
    function top(type) {
      return Object.keys(counts[type])
        .filter(function (g) { return counts[type][g] > 0; })
        .sort(function (a, b) { return counts[type][b] - counts[type][a]; })
        .slice(0, 3);
    }
    var movieGenres = top("movie");
    var tvGenres = top("tv");
    var cacheKey = "home.rec." + app.id + "." + movieGenres.join(",") + "." + tvGenres.join(",");
    return cached(cacheKey, 6 * HOUR, function () {
      var base = { sort_by: "vote_average.desc", "vote_count.gte": 400 };
      function withGenres(gs) {
        var p = {}; Object.keys(base).forEach(function (k) { p[k] = base[k]; });
        if (gs.length) p.with_genres = gs.join("|");
        return p;
      }
      return Promise.all([
        discover("movie", app.providers, withGenres(movieGenres)),
        discover("tv", app.providers, withGenres(tvGenres)),
      ]).then(function (both) { return interleave(both[0], both[1], 30); });
    }).then(function (list) {
      return list.filter(function (t) { return !seen[t.key]; }).slice(0, 20);
    });
  }

  // ---------- per-title details ----------

  function trailer(title) {
    if (!live) return Promise.resolve(null);
    return cached("home.trailer." + title.key, 7 * DAY, function () {
      return tmdb("/" + title.type + "/" + title.id + "/videos", { language: "en-US" }).then(function (d) {
        var yt = d.results.filter(function (v) { return v.site === "YouTube"; });
        function rank(v) { return (v.type === "Trailer" ? 0 : v.type === "Teaser" ? 2 : 4) + (v.official ? 0 : 1); }
        yt.sort(function (a, b) { return rank(a) - rank(b); });
        return { youtube: yt.length ? yt[0].key : "" };
      });
    }).then(function (t) { return t.youtube || null; });
  }

  // Scores as whole numbers on their own scales; null where a source has none.
  function scores(title) {
    if (!live) return Promise.resolve(Home.sampleScores(title));
    return cached("home.scores." + title.key, DAY, function () {
      var kind = title.type === "tv" ? "show" : "movie";
      var url = "https://api.mdblist.com/tmdb/" + kind + "/" + title.id + "?apikey=" + encodeURIComponent(keys.mdblist);
      function load(triesLeft) {
        return fetch(url).then(function (r) {
          if (r.status === 404) return {}; // MDBList doesn't know the title yet: no scores, not an error
          if (!r.ok) throw new Error("MDBList answered " + r.status);
          return r.json();
        }).catch(function (err) {
          if (!triesLeft) throw err;
          return new Promise(function (ok) { setTimeout(ok, 1200); }).then(function () { return load(triesLeft - 1); });
        });
      }
      return load(1)
        .then(function (d) {
          var by = {};
          (d.ratings || []).forEach(function (r) { by[r.source] = r.value; });
          return {
            rtCritic: by.tomatoes != null ? by.tomatoes : null,
            rtAudience: by.popcorn != null ? by.popcorn : null,
            imdb: by.imdb != null ? by.imdb : null,
            metacritic: by.metacritic != null ? by.metacritic : null,
          };
        });
    });
  }

  // ---------- history ("Continue watching") ----------

  function history() {
    return Home.store.get(HISTORY_KEY) || [];
  }

  function remember(title, app) {
    var entry = {};
    Object.keys(title).forEach(function (k) { entry[k] = title[k]; });
    entry.appId = app.id;
    entry.openedAt = Date.now();
    var list = history().filter(function (h) { return !(h.key === entry.key && h.appId === app.id); });
    list.unshift(entry);
    Home.store.set(HISTORY_KEY, list.slice(0, 60));
  }

  Home.catalog = {
    live: live,
    rows: [
      { id: "new", name: "New and trending", load: newAndTrending },
      { id: "continue", name: "Continue watching", load: continueWatching,
        empty: "Shows and movies you open from here will show up in this row." },
      { id: "recommended", name: "We think you'd like", load: recommended },
    ],
    trailer: trailer,
    scores: scores,
    remember: remember,
  };
})();
