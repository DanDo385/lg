// One title's details: the trailer stage and the panel beside it (service or
// reason, title, Scores | About, your score). The browse screen and the home
// screen's preview each own one, built from <template id="detail-template">.
(function () {
  "use strict";
  var Home = window.Home;
  var el = Home.el;

  var SCORES_DELAY = 250;            // ms before fetching scores, so fast scrolling stays cheap
  var VIEW_KEY = "home.facts.view";  // "scores" or "about", shared by every panel
  var instances = [];

  // TMDB's genre names (movie and TV ids share one table). The first two are shown.
  var GENRES = {"28": "Action", "12": "Adventure", "16": "Animation", "35": "Comedy", "80": "Crime",
    "99": "Documentary", "18": "Drama", "10751": "Family", "14": "Fantasy", "36": "History", "27": "Horror",
    "10402": "Music", "9648": "Mystery", "10749": "Romance", "878": "Science Fiction", "10770": "TV Movie",
    "53": "Thriller", "10752": "War", "37": "Western", "10759": "Action & Adventure", "10762": "Kids",
    "10763": "News", "10764": "Reality", "10765": "Sci-Fi & Fantasy", "10766": "Soap", "10767": "Talk",
    "10768": "War & Politics"};
  function genreNames(t) {
    return (t.genres || []).map(function (g) { return GENRES[g]; }).filter(Boolean).slice(0, 2);
  }

  // container: element to fill. options.short: compact score labels for a narrow panel.
  function Detail(container, options) {
    options = options || {};
    var self = this;
    container.appendChild(document.getElementById("detail-template").content.cloneNode(true));
    function q(sel) { return container.querySelector(sel); }
    this.n = {
      media: q(".stage-media"),
      backdrop: q(".stage-backdrop"),
      trailer: q(".stage-trailer"),
      facts: q(".facts"),
      service: q(".facts-service"),
      title: q(".facts-title"),
      meta: q(".facts-meta"),
      tabs: q(".facts-tabs"),
      overview: q(".facts-overview"),
      hint: q(".facts-hint"),
      rtCritic: q('[data-score="rtCritic"]'),
      rtAudience: q('[data-score="rtAudience"]'),
      imdb: q('[data-score="imdb"]'),
      metacritic: q('[data-score="metacritic"]'),
      stars: q('[data-score="stars"]'),
      starsFill: q(".stars-fill"),
      yours: q('[data-score="yours"]'),
    };
    if (options.short) {
      Array.prototype.forEach.call(container.querySelectorAll("dt[data-short]"), function (dt) {
        dt.textContent = dt.dataset.short;
      });
    }
    this.timers = {};
    this.token = 0;
    instances.push(this);
    this.title = null;
    Array.prototype.forEach.call(this.n.tabs.children, function (tab) {
      tab.addEventListener("click", function () { self.setView(tab.dataset.view); });
    });
    this.setView(Home.store.get(VIEW_KEY) || "scores");
  }

  // Switch the panel between scores and the description.
  Detail.prototype.setView = function (view) {
    this.view = view === "about" ? "about" : "scores";
    this.n.facts.dataset.view = this.view;
    Array.prototype.forEach.call(this.n.tabs.children, function (tab) {
      var on = tab.dataset.view === this.view;
      tab.classList.toggle("is-on", on);
      tab.setAttribute("aria-selected", String(on));
    }, this);
    Home.store.set(VIEW_KEY, this.view);
    if (this.onView) this.onView(this.view);
  };

  Detail.prototype.toggleView = function () { this.setView(this.view === "scores" ? "about" : "scores"); };
  Detail.prototype.focusTabs = function (on) { this.n.tabs.classList.toggle("is-focused", on); };
  Detail.prototype.setHint = function (text) { this.n.hint.textContent = text; };

  // Show a title: facts now, scores shortly, the trailer after trailerDelay ms.
  // label: the line above the title (the service, or why it's recommended).
  Detail.prototype.show = function (t, label, trailerDelay) {
    var self = this;
    var token = ++this.token;
    this.title = t;
    this.setFacts(t, label);
    this.clearStage();
    if (!t) return;
    if (t.backdropLarge) {
      this.n.backdrop.src = t.backdropLarge;
      this.n.backdrop.hidden = false;
    }
    clearTimeout(this.timers.scores);
    this.timers.scores = setTimeout(function () {
      Home.catalog.scores(t).then(function (s) {
        if (token === self.token) self.setScores(s);
      }).catch(function () {
        if (token === self.token) self.setScores({ failed: true });
      });
    }, SCORES_DELAY);
    this.timers.trailer = setTimeout(function () {
      Home.catalog.trailer(t).then(function (key) {
        if (token !== self.token) return;
        if (key) self.playTrailer(key);
        else self.ended(); // no trailer: the backdrop stays, and the screen may move on
      }).catch(function () { if (token === self.token) self.ended(); });
    }, trailerDelay);
  };

  Detail.prototype.setFacts = function (t, label) {
    var n = this.n;
    n.service.textContent = t ? label || "" : "";
    n.title.textContent = t ? t.title : "";
    n.meta.textContent = t ? [t.year, t.type === "tv" ? "Series" : "Movie"].concat(genreNames(t)).filter(Boolean).join(", ") : "";
    n.overview.textContent = t ? t.overview : "";
    var pending = t ? "…" : "";
    [n.rtCritic, n.rtAudience, n.imdb, n.metacritic].forEach(function (d) { d.textContent = pending; d.className = ""; });
    if (t && t.stars != null) {
      n.stars.textContent = t.stars.toFixed(1);
      n.starsFill.style.width = (t.stars / 5) * 100 + "%";
    } else {
      n.stars.textContent = t ? "No rating" : "";
      n.starsFill.style.width = "0%";
    }
    this.showYours();
  };

  // Your score for the title shown, re-read after you score it.
  Detail.prototype.showYours = function () {
    var t = this.title;
    var mine = t && Home.ratings.get(t);
    var node = this.n.yours;
    if (!t) { node.textContent = ""; node.className = ""; return; }
    if (mine) {
      node.textContent = mine.score + "/10";
      node.className = "is-yours";
    } else {
      node.textContent = "Not scored";
      node.className = "is-missing";
    }
  };

  Detail.prototype.setScores = function (s) {
    var n = this.n;
    function put(node, value, format) {
      if (s.failed) { node.textContent = "Unavailable"; node.className = "is-missing"; return; }
      if (value == null) { node.textContent = "No score"; node.className = "is-missing"; return; }
      node.textContent = format(value);
      node.className = "";
    }
    put(n.rtCritic, s.rtCritic, function (v) { return Math.round(v) + "%"; });
    put(n.rtAudience, s.rtAudience, function (v) { return Math.round(v) + "%"; });
    put(n.imdb, s.imdb, function (v) { return Number(v).toFixed(1); });
    put(n.metacritic, s.metacritic, function (v) { return String(Math.round(v)); });
  };

  Detail.prototype.playTrailer = function (key) {
    var frame = el("iframe");
    frame.tabIndex = -1;
    frame.setAttribute("allow", "autoplay; encrypted-media");
    // On the TV the app runs from file://, and YouTube refuses embeds without a web
    // address (error 153). The Mac's service hosts a player page that has one.
    var host = window.HOME_RATINGS && window.HOME_RATINGS.url;
    frame.src = host
      ? host + "/trailer?v=" + encodeURIComponent(key)
      : "https://www.youtube-nocookie.com/embed/" + key +
        "?autoplay=1&controls=0&rel=0&playsinline=1&iv_load_policy=3&cc_load_policy=0&disablekb=1&fs=0";
    frame.addEventListener("load", function () { frame.classList.add("is-ready"); });
    this.n.trailer.appendChild(frame);
  };

  // The trailer finished: fade it out to the backdrop (hiding YouTube's end screen).
  Detail.prototype.fadeTrailer = function () {
    var frame = this.n.trailer.querySelector("iframe");
    if (frame) frame.classList.add("is-ending");
  };

  // Stop the trailer and clear the picture (the facts stay).
  Detail.prototype.clearStage = function () {
    clearTimeout(this.timers.trailer);
    this.n.trailer.textContent = "";
    this.n.backdrop.hidden = true;
    this.n.backdrop.removeAttribute("src");
  };

  // The trailer finished, or there is none to play. onEnded (the home screen, a browse
  // screen) decides what's next.
  Detail.prototype.ended = function () {
    if (this.onEnded) this.onEnded();
  };

  // Stop everything in flight: trailer, pending scores.
  Detail.prototype.stop = function () {
    this.token++;
    clearTimeout(this.timers.scores);
    this.clearStage();
  };

  // Messages from the Mac's trailer page:
  //  unavailable: YouTube won't play it here (embedding blocked by its owner), so
  //    drop the frame and show the backdrop instead of an error.
  //  ended: the trailer finished. The panel's onEnded decides what's next (the home
  //    screen moves to the next pick); without one, it plays again.
  window.addEventListener("message", function (e) {
    if (e.data !== "lg-home:trailer-unavailable" && e.data !== "lg-home:trailer-ended") return;
    instances.forEach(function (d) {
      var frame = d.n.trailer.querySelector("iframe");
      if (!frame || frame.contentWindow !== e.source) return;
      if (e.data === "lg-home:trailer-unavailable") { frame.parentNode.removeChild(frame); d.ended(); return; }
      if (d.onEnded) d.onEnded();
      else e.source.postMessage("lg-home:trailer-replay", "*");
    });
  });

  Home.Detail = Detail;
})();
