// One title's details: the trailer stage and the panel beside it (service or
// reason, title, Scores | About, your score). The browse screen and the home
// screen's preview each own one, built from <template id="detail-template">.
(function () {
  "use strict";
  var Home = window.Home;
  var el = Home.el;

  var SCORES_DELAY = 250;            // ms before fetching scores, so fast scrolling stays cheap
  var VIEW_KEY = "home.facts.view";  // "scores" or "about", shared by every panel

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
        if (token === self.token && key) self.playTrailer(key);
      }).catch(function () { /* no trailer: the backdrop stays */ });
    }, trailerDelay);
  };

  Detail.prototype.setFacts = function (t, label) {
    var n = this.n;
    n.service.textContent = t ? label || "" : "";
    n.title.textContent = t ? t.title : "";
    n.meta.textContent = t ? [t.year, t.type === "tv" ? "Series" : "Movie"].filter(Boolean).join(", ") : "";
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

  // Stop the trailer and clear the picture (the facts stay).
  Detail.prototype.clearStage = function () {
    clearTimeout(this.timers.trailer);
    this.n.trailer.textContent = "";
    this.n.backdrop.hidden = true;
    this.n.backdrop.removeAttribute("src");
  };

  // Stop everything in flight: trailer, pending scores.
  Detail.prototype.stop = function () {
    this.token++;
    clearTimeout(this.timers.scores);
    this.clearStage();
  };

  // The Mac's trailer page reports when YouTube won't play a video (embedding
  // blocked by its owner): drop the frame so the backdrop shows, not an error.
  window.addEventListener("message", function (e) {
    if (e.data !== "lg-home:trailer-unavailable") return;
    Array.prototype.forEach.call(document.querySelectorAll(".stage-trailer iframe"), function (f) {
      if (f.contentWindow === e.source) f.parentNode.removeChild(f);
    });
  });

  Home.Detail = Detail;
})();
