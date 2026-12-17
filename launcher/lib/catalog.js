// Titles, trailers and scores. TMDB supplies what is streaming on each service
// (US subscriptions, plus Amazon store and channel offers), artwork and trailers; MDBList supplies the scores.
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
      popularity: r.popularity || 0,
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

  function catalogKey(app) { return app.amazonOffers ? app.id + ".all" : app.id; }

  function amazonChannel(p) { return /amazon channel\s*$/i.test(p.provider_name); }

  // All concurrent Amazon shelves share one directory lookup per media type.
  var loadingProviders = {};
  function discoveryProviders(type, app) {
    if (!app.amazonOffers) return Promise.resolve(app.providers.join("|"));
    if (!loadingProviders[type]) {
      loadingProviders[type] = cached("home.amazonProviders." + type, DAY, function () {
        return tmdb("/watch/providers/" + type, { watch_region: "US" }).then(function (d) {
          var ids = new Set(app.providers);
          d.results.forEach(function (p) { if (amazonChannel(p)) ids.add(p.provider_id); });
          return Array.from(ids).join("|");
        });
      }).finally(function () { delete loadingProviders[type]; });
    }
    return loadingProviders[type];
  }

  function discover(type, app, extra) {
    var params = {
      watch_region: "US",
      include_adult: "false",
      language: "en-US",
    };
    Object.keys(extra).forEach(function (k) { params[k] = extra[k]; });
    if (!app.amazonOffers) params.with_watch_monetization_types = "flatrate";
    return discoveryProviders(type, app).then(function (providers) {
      params.with_watch_providers = providers;
      return tmdb("/discover/" + type, params);
    }).then(function (d) {
      return d.results.map(function (r) { return toTitle(r, type); });
    });
  }

  // ---------- rows ----------

  function newAndTrending(app) {
    if (!live) return Promise.resolve(Home.samples.slice(0, 10));
    return cached("home.new2." + catalogKey(app), 6 * HOUR, function () {
      return Promise.all([
        discover("movie", app, {
          sort_by: "popularity.desc",
          "primary_release_date.gte": isoDaysAgo(365),
          "vote_count.gte": 20,
        }),
        discover("tv", app, {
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
  var ANIMATION = "16";
  var WORLD = "ko|ja|es|fr|de|it|da|sv|no|nb|hi|pt|tr|pl|nl|zh|cn|th|fi|he|id|ru|is|ta|te|ml|tl|ar";

  // ---------- "We think you'd like" ----------
  // lib/recommend.js ranks; this gathers what it ranks: a pool of titles on the
  // service, TMDB's "people who liked X also liked" lists for the titles you
  // scored 4 or 5, and an availability check for strong picks outside the pool.

  var R = Home.recommend;
  var TV_GENRE_FOR = { 28: 10759, 12: 10759, 878: 10765, 14: 10765, 10752: 10768 };

  function settle(promise) { return promise.catch(function () { return []; }); }

  function servicePool(app) {
    return cached("home.pool3." + catalogKey(app), 12 * HOUR, function () {
      var popular = { sort_by: "popularity.desc", "vote_count.gte": 100 };
      var best = { sort_by: "vote_average.desc" };
      function p(base, extra) {
        var o = {}; [base, extra].forEach(function (x) { Object.keys(x).forEach(function (k) { o[k] = x[k]; }); });
        return o;
      }
      return Promise.all([
        settle(discover("movie", app, popular)),
        settle(discover("movie", app, p(popular, { page: 2 }))),
        settle(discover("movie", app, p(best, { "vote_count.gte": 1000 }))),
        settle(discover("tv", app, popular)),
        settle(discover("tv", app, p(popular, { page: 2 }))),
        settle(discover("tv", app, p(best, { "vote_count.gte": 300 }))),
        // From around the world: the popular and the best rated. Animation is left
        // out here: anime otherwise fills most of these lists (it still comes in
        // through the other lists and your genres if you score it well).
        settle(discover("movie", app, p(popular, { with_original_language: WORLD, without_genres: ANIMATION }))),
        settle(discover("tv", app, p(popular, { with_original_language: WORLD, without_genres: ANIMATION }))),
        settle(discover("movie", app, p(best, { "vote_count.gte": 300, with_original_language: WORLD, without_genres: ANIMATION }))),
        settle(discover("tv", app, p(best, { "vote_count.gte": 100, with_original_language: WORLD, without_genres: ANIMATION }))),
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
    return cached("home.gpool." + catalogKey(app) + "." + top.join(","), 12 * HOUR, function () {
      var base = { sort_by: "vote_average.desc", "vote_count.gte": 200 };
      return Promise.all([
        settle(discover("movie", app, { sort_by: base.sort_by, "vote_count.gte": 200, with_genres: top.join("|") })),
        settle(discover("tv", app, { sort_by: base.sort_by, "vote_count.gte": 200, with_genres: tv.join("|") })),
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

  function availability(title) {
    return cached("home.offers." + title.key, DAY, function () {
      return tmdb("/" + title.type + "/" + title.id + "/watch/providers").then(function (d) {
        var us = d.results.US || {};
        var offers = {};
        ["flatrate", "ads", "free", "rent", "buy"].forEach(function (kind) {
          if (us[kind]) offers[kind] = us[kind].map(function (p) {
            return amazonChannel(p) ? "amazon-channel" : p.provider_id;
          });
        });
        return offers;
      });
    });
  }

  function access(offers, app) {
    function has(kind) {
      return offers[kind] && offers[kind].some(function (id) { return app.providers.indexOf(id) >= 0; });
    }
    if (has("flatrate")) return "Subscription";
    if (!app.amazonOffers) return null;
    if (has("free")) return "Free";
    if (has("ads")) return "Free with ads";
    if (offers.flatrate && offers.flatrate.indexOf("amazon-channel") >= 0) return "Add-on channel";
    var buy = has("buy");
    return has("rent") ? (buy ? "Rent or buy" : "Rent") : buy ? "Buy" : null;
  }

  function onService(title, app) {
    return availability(title).then(function (a) { return Boolean(access(a, app)); });
  }

  function search(query, page) {
    var apps = servicesWithTitles();
    if (!keys.tmdb) {
      var matches = [];
      Home.samples.forEach(function (title, i) {
        if (title.title.toLowerCase().indexOf(query.toLowerCase()) !== -1)
          matches.push({ title: title, apps: [apps[i % apps.length]] });
      });
      return Promise.resolve({ matches: matches, more: false });
    }
    return tmdb("/search/multi", { query: query, include_adult: false, language: "en-US", page: page }).then(function (d) {
      var titles = d.results.filter(function (r) { return r.media_type === "movie" || r.media_type === "tv"; });
      return inTurn(titles, 4, function (r) {
        var title = toTitle(r, r.media_type);
        return availability(title).then(function (a) {
          var labels = {};
          var services = apps.filter(function (app) {
            var offer = access(a, app);
            if (offer && offer !== "Subscription") labels[app.id] = offer;
            return Boolean(offer);
          });
          return services.length ? { title: title, apps: services, labels: labels } : null;
        });
      }).then(function (items) { return { matches: items.filter(Boolean), more: page < Math.min(500, d.total_pages) }; });
    });
  }

  // A title preview is scoped to one service, not to your ratings profile.
  function related(title, app) {
    if (!keys.tmdb) return Promise.resolve(Home.samples.filter(function (t) {
      return t.type === title.type && t.key !== title.key;
    }));
    return similarTo(title).then(function (candidates) {
      var seen = new Set([title.key]);
      var unique = candidates.filter(function (t) {
        if (seen.has(t.key)) return false;
        seen.add(t.key);
        return true;
      }).slice(0, 16);
      return inTurn(unique, 4, function (t) {
        return onService(t, app).then(function (yes) { return yes ? t : null; });
      }).then(function (items) {
        var matches = items.filter(Boolean);
        if (matches.length || !title.genres.length) return matches.slice(0, 8);
        // TMDB's direct recommendations can all be on other services. Fall
        // back to the same format and genres, still requiring this service.
        return discover(title.type, app, {
          with_genres: title.genres.slice(0, 2).join(","), sort_by: "popularity.desc",
        }).then(function (list) { return list.filter(function (t) { return t.key !== title.key; }).slice(0, 8); });
      });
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
    return cached("home.rec2." + catalogKey(app) + "." + R.signature(ratings, history()), 6 * HOUR, function () {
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

  function copy(t, extra) {
    var o = {};
    [t, extra || {}].forEach(function (x) { Object.keys(x).forEach(function (k) { o[k] = x[k]; }); });
    return o;
  }

  // Titles you've scored are left out of the shared lists: you've seen them.
  function unscored(list) {
    var scored = {};
    Home.ratings.all().forEach(function (r) { scored[r.key] = true; });
    return list.filter(function (p) { return !scored[p.title.key]; });
  }

  function servicesWithTitles() {
    return (window.HOME_APPS || []).filter(function (a) { return a.providers; });
  }

  // ---------- trending across every service ----------
  // Each service's "New and trending" row, merged and ordered by TMDB popularity.
  function trending(limit) {
    var apps = servicesWithTitles();
    return Promise.all(apps.map(function (app) {
      return settle(newAndTrending(app)).then(function (list) {
        return list.map(function (t, i) { return { title: t, app: app, rank: i }; });
      });
    })).then(function (lists) {
      var seen = {};
      var all = [].concat.apply([], lists).sort(function (a, b) {
        return (b.title.popularity || 0) - (a.title.popularity || 0) || a.rank - b.rank;
      }).filter(function (p) {
        if (seen[p.title.key]) return false;
        return (seen[p.title.key] = true);
      });
      return unscored(all).slice(0, limit || 30);
    });
  }

  // ---------- critics' favorites ----------
  // TMDB's best-rated titles on each service, re-ranked by the critics: the
  // average of Rotten Tomatoes (critics) and Metacritic, whichever it has.
  var CRITICS_PER_SERVICE = 6; // each of movies and series: keeps MDBList lookups down

  function criticScore(s) {
    var v = [s.rtCritic, s.metacritic].filter(function (x) { return x != null; });
    return v.length ? Math.round(v.reduce(function (a, b) { return a + b; }, 0) / v.length) : null;
  }

  function inTurn(items, size, work) { // a few lookups at a time, so MDBList doesn't refuse them
    var out = [];
    var i = 0;
    function next() {
      if (i >= items.length) return Promise.resolve(out);
      var batch = items.slice(i, i += size);
      return Promise.all(batch.map(work)).then(function (res) { out = out.concat(res); return next(); });
    }
    return next();
  }

  function criticsCandidates() {
    var apps = servicesWithTitles();
    if (!live) return Promise.resolve(Home.samples.map(function (t, i) { return { title: t, app: apps[i % apps.length] }; }));
    return Promise.all(apps.map(function (app) {
      return Promise.all([
        settle(discover("movie", app, { sort_by: "vote_average.desc", "vote_count.gte": 1500 })),
        settle(discover("tv", app, { sort_by: "vote_average.desc", "vote_count.gte": 400 })),
      ]).then(function (both) {
        return interleave(both[0].slice(0, CRITICS_PER_SERVICE), both[1].slice(0, CRITICS_PER_SERVICE), 99)
          .map(function (t) { return { title: t, app: app }; });
      });
    })).then(function (lists) {
      var seen = {};
      return [].concat.apply([], lists).filter(function (p) {
        if (seen[p.title.key]) return false;
        return (seen[p.title.key] = true);
      });
    });
  }

  function criticsFavorites(limit) {
    var build = function () {
      return criticsCandidates().then(function (cands) {
        return inTurn(cands, 4, function (p) {
          return scores(p.title).then(function (s) {
            var c = criticScore(s);
            return c == null ? null : { title: copy(p.title, { critics: c, reason: c + "% with critics" }), appId: p.app.id };
          }, function () { return null; });
        });
      }).then(function (scored) {
        var list = scored.filter(Boolean).sort(function (a, b) {
          return b.title.critics - a.title.critics || (b.title.stars || 0) - (a.title.stars || 0);
        });
        if (!list.length) throw new Error("no critics' scores came back");
        return list;
      });
    };
    var apps = servicesWithTitles();
    var load = live ? cached("home.critics." + apps.map(catalogKey).join(","), 3 * DAY, build) : build();
    return load.then(function (list) {
      var byId = {};
      apps.forEach(function (a) { byId[a.id] = a; });
      var out = list.filter(function (p) { return byId[p.appId]; }).map(function (p) { return { title: p.title, app: byId[p.appId] }; });
      return unscored(out).slice(0, limit || 30);
    });
  }

  // ---------- per-title details ----------

  function trailer(title) {
    if (!keys.tmdb || String(title.id).indexOf("sample") === 0) return Promise.resolve(null);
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
    if (String(title.id).indexOf("sample") === 0) return Promise.resolve(Home.sampleScores(title));
    if (!keys.mdblist) return Promise.resolve({});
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
      { id: "continue", name: "Continue watching", load: continueWatching }, // hidden while empty
      { id: "recommended", name: "We think you'd like", load: recommended },
    ],
    topPicks: topPicks,
    search: search,
    related: related,
    // The home screen's lists on the right, in tab order.
    lists: [
      { id: "foryou", tab: "For you", name: "We think you'd like", load: topPicks,
        empty: "Nothing to suggest yet. Score a few shows and picks show up here." },
      { id: "trending", tab: "Trending", name: "Trending everywhere", load: trending,
        empty: "Nothing trending came back. It tries again when you come back here." },
      { id: "critics", tab: "Critics", name: "Critics' favorites", load: criticsFavorites,
        empty: "Couldn't get critics' scores right now. It tries again when you come back here." },
    ],
    trailer: trailer,
    scores: scores,
    remember: remember,
  };
})();
