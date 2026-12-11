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

  // Original languages other than English that the pools also draw from, so shows
  // from around the world (Gomorrah, Dark, Money Heist ...) compete with the rest.
  var WORLD = "ko|ja|es|fr|de|it|da|sv|no|nb|hi|pt|tr|pl|nl|zh|cn|th|fi|he|id|ru|is|ta|te|ml|tl|ar";

  // ---------- "We think you'd like" ----------
  // lib/recommend.js ranks; this gathers what it ranks: a pool of titles on the
  // service, TMDB's "people who liked X also liked" lists for the titles you
  // scored 4 or 5, and an availability check for strong picks outside the pool.

  var R = Home.recommend;
  var TV_GENRE_FOR = { 28: 10759, 12: 10759, 878: 10765, 14: 10765, 10752: 10768 };

  function settle(promise) { return promise.catch(function () { return []; }); }

  function servicePool(app) {
    return cached("home.pool2." + app.id, 12 * HOUR, function () {
      var popular = { sort_by: "popularity.desc", "vote_count.gte": 100 };
      var best = { sort_by: "vote_average.desc" };
      function p(base, extra) {
        var o = {}; [base, extra].forEach(function (x) { Object.keys(x).forEach(function (k) { o[k] = x[k]; }); });
        return o;
      }
      return Promise.all([
        settle(discover("movie", app.providers, popular)),
        settle(discover("movie", app.providers, p(popular, { page: 2 }))),
        settle(discover("movie", app.providers, p(best, { "vote_count.gte": 1000 }))),
        settle(discover("tv", app.providers, popular)),
        settle(discover("tv", app.providers, p(popular, { page: 2 }))),
        settle(discover("tv", app.providers, p(best, { "vote_count.gte": 300 }))),
        // From around the world: the popular and the best rated
        settle(discover("movie", app.providers, p(popular, { with_original_language: WORLD }))),
        settle(discover("tv", app.providers, p(popular, { with_original_language: WORLD }))),
        settle(discover("movie", app.providers, p(best, { "vote_count.gte": 300, with_original_language: WORLD }))),
        settle(discover("tv", app.providers, p(best, { "vote_count.gte": 100, with_original_language: WORLD }))),
      ]).then(function (lists) { return [].concat.apply([], lists); });
    });
  }

  // The service's best titles in the genres you score highest.
  function genrePool(app, prof) {
    var top = Object.keys(prof.genres)
      .filter(function (g) { return prof.genres[g] > 0.3; })
      .sort(function (a, b) { return prof.genres[b] - prof.genres[a]; })
      .slice(0, 3);
    if (!top.length) return Promise.resolve([]);
    var tv = top.map(function (g) { return TV_GENRE_FOR[g] || g; });
    return cached("home.gpool." + app.id + "." + top.join(","), 12 * HOUR, function () {
      var base = { sort_by: "vote_average.desc", "vote_count.gte": 200 };
      return Promise.all([
        settle(discover("movie", app.providers, { sort_by: base.sort_by, "vote_count.gte": 200, with_genres: top.join("|") })),
        settle(discover("tv", app.providers, { sort_by: base.sort_by, "vote_count.gte": 200, with_genres: tv.join("|") })),
      ]).then(function (lists) { return lists[0].concat(lists[1]); });
    });
  }

  // TMDB's "people who liked this also liked", best first.
  function similarTo(seed) {
    return cached("home.similar." + seed.key, 7 * DAY, function () {
      function page(n) {
        return tmdb("/" + seed.type + "/" + seed.id + "/recommendations", { language: "en-US", page: n })
          .then(function (d) { return d.results; }, function () { return []; });
      }
      return Promise.all([page(1), page(2)]).then(function (pages) {
        return pages[0].concat(pages[1]).filter(function (r) { return r.backdrop_path; })
          .map(function (r) { return toTitle(r, r.media_type === "tv" || r.media_type === "movie" ? r.media_type : seed.type); });
      });
    });
  }

  function onService(title, app) {
    return cached("home.avail." + title.key, 7 * DAY, function () {
      return tmdb("/" + title.type + "/" + title.id + "/watch/providers").then(function (d) {
        var us = (d.results && d.results.US && d.results.US.flatrate) || [];
        return { ids: us.map(function (x) { return x.provider_id; }) };
      });
    }).then(function (a) {
      return app.providers.some(function (p) { return a.ids.indexOf(p) >= 0; });
    });
  }

  function recommended(app) {
    var ratings = Home.ratings.all();
    var prof = R.profile(ratings, history());
    if (!live) return Promise.resolve(R.rank(Home.samples.slice(2, 12), prof, {}));
    if (!prof.signals) {
      // Nothing scored or opened yet: the service's best rated titles.
      return servicePool(app).then(function (pool) { return R.rank(pool, prof, {}).slice(0, 20); });
    }
    return cached("home.rec2." + app.id + "." + R.signature(ratings, history()), 6 * HOUR, function () {
      return Promise.all([
        servicePool(app),
        genrePool(app, prof),
        Promise.all(prof.seeds.map(function (s) { return settle(similarTo(s)); })),
      ]).then(function (res) {
        var candidates = res[0].concat(res[1]);
        var inPool = {};
        candidates.forEach(function (t) { inPool[t.key] = true; });
        var similar = {};
        var outside = {};
        prof.seeds.forEach(function (s, i) {
          similar[s.key] = res[2][i].map(function (t) { return t.key; });
          res[2][i].forEach(function (t) { if (!inPool[t.key]) outside[t.key] = t; });
        });
        // The strongest "more like this" picks the pool missed, if this service has them.
        var strong = R.rank(Object.keys(outside).map(function (k) { return outside[k]; }), prof, similar)
          .filter(function (t) { return t.reason.indexOf("Because") === 0; })
          .slice(0, 24);
        return Promise.all(strong.map(function (t) {
          return onService(t, app).then(function (ok) { return ok ? t : null; }, function () { return null; });
        })).then(function (extra) {
          return R.rank(candidates.concat(extra.filter(Boolean)), prof, similar).slice(0, 20);
        });
      });
    });
  }

  // ---------- top picks across every service ----------
  // Each service's recommendations, merged and ranked together. The scores come
  // from the same ranking, so they compare across services. A title on several
  // services is listed once, on the service where it ranked highest.
  function topPicks(limit) {
    var apps = (window.HOME_APPS || []).filter(function (a) { return a.providers; });
    return Promise.all(apps.map(function (app) {
      return recommended(app).then(function (list) {
        return list.map(function (t) { return { title: t, app: app }; });
      }, function () { return []; });
    })).then(function (lists) {
      var best = {};
      [].concat.apply([], lists).forEach(function (p) {
        var cur = best[p.title.key];
        if (!cur || p.title.score > cur.title.score) best[p.title.key] = p;
      });
      return Object.keys(best).map(function (k) { return best[k]; }).sort(function (a, b) {
        return b.title.score - a.title.score || (b.title.stars || 0) - (a.title.stars || 0);
      }).slice(0, limit || 30);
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
    topPicks: topPicks,
    trailer: trailer,
    scores: scores,
    remember: remember,
  };
})();
