// A service's browse screen: trailer stage, score panel, three shelves.
(function () {
  "use strict";
  var Home = window.Home;
  var el = Home.el;

  var TRAILER_DELAY = 900;  // ms on a title before its trailer starts
  var SCORES_DELAY = 250;   // ms before fetching scores, so fast scrolling stays cheap
  var CARD_STEP = 399;      // card width + gap, must match style.css
  var VIEW_KEY = "home.facts.view"; // "scores" or "about", kept between titles and visits

  function BrowseScreen(router) {
    this.router = router;
    this.node = document.getElementById("browse");
    this.app = null;
    this.timers = {};
    this.focusToken = 0;
    var self = this;
    this.focus = new Home.Focus({ onChange: function (item, row, col) { self.onFocus(item, row, col); } });
    this.n = {
      service: document.getElementById("facts-service"),
      title: document.getElementById("facts-title"),
      meta: document.getElementById("facts-meta"),
      overview: document.getElementById("facts-overview"),
      hint: document.getElementById("facts-hint"),
      rtCritic: document.getElementById("score-rt-critic"),
      rtAudience: document.getElementById("score-rt-audience"),
      imdb: document.getElementById("score-imdb"),
      metacritic: document.getElementById("score-metacritic"),
      stars: document.getElementById("score-stars"),
      starsFill: document.getElementById("score-stars-fill"),
      yours: document.getElementById("score-yours"),
      backdrop: document.getElementById("stage-backdrop"),
      trailer: document.getElementById("stage-trailer"),
      track: document.getElementById("shelves-track"),
      facts: document.getElementById("facts"),
      tabs: document.getElementById("facts-tabs"),
    };
    this.onTabs = false; // true while the Scores/About tabs have focus
    Array.prototype.forEach.call(this.n.tabs.children, function (tab) {
      tab.addEventListener("click", function () { self.setView(tab.dataset.view); });
    });
    this.setView(Home.store.get(VIEW_KEY) || "scores");
  }

  // Switch the panel between scores and the description.
  BrowseScreen.prototype.setView = function (view) {
    this.view = view === "about" ? "about" : "scores";
    this.n.facts.dataset.view = this.view;
    Array.prototype.forEach.call(this.n.tabs.children, function (tab) {
      var on = tab.dataset.view === this.view;
      tab.classList.toggle("is-on", on);
      tab.setAttribute("aria-selected", String(on));
    }, this);
    Home.store.set(VIEW_KEY, this.view);
    this.setHint();
  };

  BrowseScreen.prototype.setHint = function () {
    if (!this.app) return;
    this.n.hint.textContent = this.onTabs
      ? "Left and Right to switch, Down to go back"
      : "OK to watch, hold OK to score, Up for " + (this.view === "scores" ? "About" : "Scores");
  };

  // Up from the top row puts focus on the tabs; Down takes it back to the title.
  BrowseScreen.prototype.enterTabs = function (on) {
    var cur = this.focus.active;
    if (on && !cur) return;
    this.onTabs = on;
    this.n.tabs.classList.toggle("is-focused", on);
    if (cur) cur.node.classList.toggle("is-focused", !on);
    this.setHint();
  };

  BrowseScreen.prototype.open = function (app) {
    var self = this;
    this.app = app;
    this.focus = new Home.Focus({ onChange: function (item, row, col) { self.onFocus(item, row, col); } });
    this.n.service.textContent = app.name;
    this.onTabs = false;
    this.n.tabs.classList.remove("is-focused");
    this.setHint();
    this.n.track.textContent = "";
    this.n.track.style.transform = "";
    this.clearStage();
    this.setFacts(null);

    var shelves = Home.catalog.rows.map(function (def) {
      var section = el("section", "shelf");
      section.appendChild(el("h2", "shelf-name", def.name));
      var list = el("ul", "cards");
      section.appendChild(list);
      var note = el("p", "shelf-note", "Loading");
      section.appendChild(note);
      self.n.track.appendChild(section);
      return { def: def, section: section, list: list, note: note };
    });
    this.shelves = shelves;
    this.touched = false; // until you move, focus follows the topmost row that has loaded
    this.focus.setRows(shelves.map(function () { return []; }));

    shelves.forEach(function (shelf, r) {
      shelf.def.load(app).then(function (titles) {
        if (self.app !== app) return;
        self.fillShelf(shelf, r, titles);
      }).catch(function (err) {
        if (self.app !== app) return;
        shelf.note.textContent = "Couldn't load this row: " + (err && err.message ? err.message : "network error") + ".";
        shelf.note.hidden = false;
      });
    });
  };

  BrowseScreen.prototype.fillShelf = function (shelf, r, titles) {
    var self = this;
    var items = titles.map(function (t, c) {
      var li = el("li", "card");
      var art = el("div", "card-art");
      if (t.backdrop) {
        var img = el("img");
        img.src = t.backdrop;
        img.alt = "";
        img.loading = "lazy";
        art.appendChild(img);
      } else {
        art.appendChild(el("span", "card-art-fallback", t.title));
      }
      li.appendChild(art);
      li.appendChild(el("p", "card-name", t.title));
      li.addEventListener("mouseenter", function () { if (self.router.screen === self) self.focus.focus(r, c); });
      li.addEventListener("click", function () { self.focus.focus(r, c); self.select(); });
      shelf.list.appendChild(li);
      return { node: li, data: t };
    });
    if (items.length) {
      shelf.note.hidden = true;
    } else {
      shelf.note.textContent = shelf.def.empty || "Nothing here right now.";
      shelf.note.hidden = false;
    }
    var rows = this.focus.rows.slice();
    rows[r] = items;
    this.focus.setRows(rows);
    // Rows load in any order. Until you move, focus sits on the topmost loaded row.
    if (!this.touched) {
      for (var top = 0; top < rows.length; top++) if (this.focus.focus(top, 0)) break;
    }
  };

  BrowseScreen.prototype.onFocus = function (item, row, col) {
    var self = this;
    var title = item.data;
    var token = ++this.focusToken;

    // Keep the focused row at the top of the shelf area and the card in view.
    var shelf = this.shelves[row];
    this.n.track.style.transform = "translateY(" + -shelf.section.offsetTop + "px)";
    var shift = Math.max(0, col - 3) * CARD_STEP;
    shelf.list.style.transform = "translateX(" + -shift + "px)";

    this.setFacts(title);
    this.clearStage();
    if (title.backdropLarge) {
      this.n.backdrop.src = title.backdropLarge;
      this.n.backdrop.hidden = false;
    }

    clearTimeout(this.timers.scores);
    this.timers.scores = setTimeout(function () {
      Home.catalog.scores(title).then(function (s) {
        if (token === self.focusToken) self.setScores(s);
      }).catch(function () {
        if (token === self.focusToken) self.setScores({ failed: true });
      });
    }, SCORES_DELAY);

    clearTimeout(this.timers.trailer);
    this.timers.trailer = setTimeout(function () {
      Home.catalog.trailer(title).then(function (key) {
        if (token === self.focusToken && key) self.playTrailer(key);
      }).catch(function () { /* no trailer: the backdrop stays */ });
    }, TRAILER_DELAY);
  };

  BrowseScreen.prototype.setFacts = function (t) {
    var n = this.n;
    // Recommendations say why they're here ("Because you liked ..."); others name the service.
    n.service.textContent = (t && t.reason) || (this.app ? this.app.name : "");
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
    this.showYours(t);
  };

  BrowseScreen.prototype.showYours = function (t) {
    var mine = t && Home.ratings.get(t);
    var node = this.n.yours;
    if (!t) { node.textContent = ""; node.className = ""; return; }
    if (mine) {
      node.textContent = "\u2605".repeat(mine.stars) + " " + mine.stars + "/5";
      node.className = "is-yours";
    } else {
      node.textContent = "Not scored";
      node.className = "is-missing";
    }
  };

  BrowseScreen.prototype.setScores = function (s) {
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

  BrowseScreen.prototype.playTrailer = function (key) {
    var frame = el("iframe");
    frame.tabIndex = -1;
    frame.setAttribute("allow", "autoplay; encrypted-media");
    // On the TV the app runs from file://, and YouTube refuses embeds without a web
    // address (error 153). The Mac's service hosts a player page that has one.
    var host = window.HOME_RATINGS && window.HOME_RATINGS.url;
    frame.src = host
      ? host + "/trailer?v=" + encodeURIComponent(key)
      : "https://www.youtube-nocookie.com/embed/" + key +
        "?autoplay=1&controls=0&rel=0&playsinline=1&iv_load_policy=3&cc_load_policy=0&disablekb=1&fs=0&loop=1&playlist=" + key;
    frame.addEventListener("load", function () { frame.classList.add("is-ready"); });
    this.n.trailer.appendChild(frame);
  };

  BrowseScreen.prototype.clearStage = function () {
    clearTimeout(this.timers.trailer);
    this.n.trailer.textContent = "";
    this.n.backdrop.hidden = true;
    this.n.backdrop.removeAttribute("src");
  };

  BrowseScreen.prototype.select = function () {
    var item = this.focus.current();
    if (!item) return;
    Home.catalog.remember(item.data, this.app);
    this.router.watch(this.app, item.data);
  };

  // Hold OK: score the focused title without opening it.
  BrowseScreen.prototype.score = function () {
    var item = this.focus.current();
    if (!item) return;
    var self = this;
    var title = item.data;
    clearTimeout(this.timers.trailer);
    this.n.trailer.textContent = ""; // quiet while the sheet is up
    this.router.askScore({
      title: title,
      appId: this.app.id,
      appName: this.app.name,
      source: "browsing",
      onDone: function () {
        var cur = self.focus.current();
        if (cur && cur.data === title) self.focus.refresh(); // redraw score, restart trailer
      },
    });
  };

  BrowseScreen.prototype.key = function (k) {
    if (k === "left" || k === "right" || k === "up" || k === "down") this.touched = true;
    if (this.onTabs) {
      switch (k) {
        case "left": this.setView("scores"); break;
        case "right": this.setView("about"); break;
        case "ok": this.setView(this.view === "scores" ? "about" : "scores"); break;
        case "down": this.enterTabs(false); break;
        case "back": this.router.goHome(); break;
      }
      return;
    }
    switch (k) {
      case "left": this.focus.horizontal(-1); break;
      case "right": this.focus.horizontal(1); break;
      case "up": if (!this.focus.vertical(-1)) this.enterTabs(true); break;
      case "down": this.focus.vertical(1); break;
      case "ok": this.select(); break;
      case "hold": this.score(); break;
      case "back": this.router.goHome(); break;
    }
  };

  BrowseScreen.prototype.show = function () { this.node.hidden = false; };
  BrowseScreen.prototype.hide = function () {
    this.node.hidden = true;
    this.app = null;
    this.focusToken++;
    clearTimeout(this.timers.scores);
    this.clearStage();
  };

  Home.BrowseScreen = BrowseScreen;
})();
