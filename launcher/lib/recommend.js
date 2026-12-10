// "We think you'd like": a taste profile from your scores, then a ranking of
// titles on the service. Pure functions, no network: catalog.js gathers the
// candidates and TMDB's "people who liked X also liked" lists, this ranks them.
(function () {
  "use strict";
  var Home = window.Home;

  // How much a score (1-10) pulls a title's genres (and its "more like this") toward you.
  // 6 is a shrug, 7 and up pull, 5 and down push away.
  var PULL = { 1: -2, 2: -1.6, 3: -1.2, 4: -0.8, 5: -0.3, 6: 0.25, 7: 0.7, 8: 1.2, 9: 1.6, 10: 2 };
  // Half points (7.5) pull halfway between their neighbours.
  function pull(score) {
    return ((PULL[Math.floor(score)] || 0) + (PULL[Math.ceil(score)] || 0)) / 2;
  }
  var LIKED = 7;         // this score and up seeds "more like this"
  var OPENED = 0.3;      // opened from the launcher but never scored
  var MAX_SEEDS = 8;     // favourites whose "more like this" lists are used
  var WEIGHTS = { similar: 1.5, genre: 1.0, quality: 0.4 };

  // TMDB uses different genre ids for series; map them onto the movie ones so a
  // 5-star sci-fi film also lifts sci-fi series.
  var TV_GENRES = { 10759: [28, 12], 10765: [878, 14], 10768: [10752], 10762: [10751], 10764: [99], 10767: [35] };

  function genresOf(t) {
    var out = [];
    (t.genres || []).forEach(function (g) {
      (TV_GENRES[g] || [g]).forEach(function (m) { if (out.indexOf(m) < 0) out.push(m); });
    });
    return out;
  }

  // ratings: [{key, type, id, title, genres, score, ratedAt}], history: titles you opened.
  function profile(ratings, history) {
    var genres = {};
    var seen = {};
    var seeds = [];
    function add(t, w) { genresOf(t).forEach(function (g) { genres[g] = (genres[g] || 0) + w; }); }
    ratings.forEach(function (r) {
      seen[r.key] = true;
      var w = pull(r.score);
      add(r, w);
      if (r.score >= LIKED) seeds.push({ key: r.key, type: r.type, id: r.id, title: r.title, weight: w, at: r.ratedAt || 0 });
    });
    (history || []).forEach(function (h) {
      if (seen[h.key]) return;
      seen[h.key] = true;
      add(h, OPENED);
    });
    // Scale genre affinity into -1..1 so it is comparable with the other signals.
    var max = 0;
    Object.keys(genres).forEach(function (g) { max = Math.max(max, Math.abs(genres[g])); });
    if (max) Object.keys(genres).forEach(function (g) { genres[g] /= max; });
    seeds.sort(function (a, b) { return b.weight - a.weight || b.at - a.at; });
    return { genres: genres, seen: seen, seeds: seeds.slice(0, MAX_SEEDS), signals: ratings.length + (history || []).length };
  }

  // A short stable fingerprint: recommendations are recomputed when it changes.
  function signature(ratings, history) {
    var latest = 0;
    ratings.forEach(function (r) { latest = Math.max(latest, r.ratedAt || 0); });
    return ratings.length + "." + latest + "." + (history || []).length;
  }

  // pool: candidate titles on the service. similar: { seedKey: [title keys, best first] }.
  // Returns the pool minus what you've seen, best first, each with score and reason.
  function rank(pool, prof, similar) {
    var bySeed = {};
    prof.seeds.forEach(function (s) { bySeed[s.key] = s; });
    var unique = {};
    pool.forEach(function (t) { if (!prof.seen[t.key] && !unique[t.key]) unique[t.key] = t; });

    var out = Object.keys(unique).map(function (k) {
      var t = unique[k];
      // Liked by people who liked your favourites: more seeds, higher in their list, stronger.
      var sim = 0;
      var best = null;
      var bestPart = 0;
      Object.keys(similar || {}).forEach(function (seedKey) {
        var seed = bySeed[seedKey];
        if (!seed) return;
        var pos = similar[seedKey].indexOf(k);
        if (pos < 0) return;
        var part = seed.weight / (1 + pos / 5);
        sim += part;
        if (part > bestPart) { bestPart = part; best = seed; }
      });
      var gs = genresOf(t);
      var genre = 0;
      // Sum over the title's genres, damped by sqrt(count): one strong match isn't
      // drowned by genres you have no opinion on, and many weak ones don't pile up.
      gs.forEach(function (g) { genre += prof.genres[g] || 0; });
      if (gs.length) genre = Math.max(-1, Math.min(1, genre / Math.sqrt(gs.length)));
      var quality = t.stars == null ? 0 : Math.max(-1, Math.min(1, (t.stars - 3) / 1.5));
      var score = WEIGHTS.similar * Math.min(sim, 3) + WEIGHTS.genre * genre + WEIGHTS.quality * quality;
      var copy = {};
      Object.keys(t).forEach(function (p) { copy[p] = t[p]; });
      copy.score = Math.round(score * 1000) / 1000;
      copy.reason = best ? "Because you liked " + best.title : genre > 0.5 ? "In genres you score highly" : "";
      return copy;
    });
    out.sort(function (a, b) { return b.score - a.score || (b.stars || 0) - (a.stars || 0); });
    return out;
  }

  Home.recommend = { profile: profile, signature: signature, rank: rank, genresOf: genresOf, PULL: PULL, pull: pull, LIKED: LIKED, MAX_SEEDS: MAX_SEEDS };
})();
