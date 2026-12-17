// A service's browse screen: trailer stage, score panel, three shelves.
(function () {
  "use strict";
  var Home = window.Home;
  var el = Home.el;

  var TRAILER_DELAY = 3000; // ms on a title before its trailer starts
  var FADE_MS = 600;        // a finished trailer's fade to the backdrop, as in style.css
  var NO_TRAILER_WAIT = 3000; // ms on a title without a trailer before moving on
  var CARD_STEP = 399;      // card width + gap, must match style.css

  function BrowseScreen(router) {
    var self = this;
    this.router = router;
    this.node = document.getElementById("browse");
    this.app = null;
    this.track = document.getElementById("shelves-track");
    this.detail = new Home.Detail(document.getElementById("browse-stage"));
    this.detail.onView = function () { self.setHint(); };
    this.detail.onEnded = function () { self.trailerEnded(); };
    this.focus = new Home.Focus({ onChange: function (item, row, col) { self.onFocus(item, row, col); } });
    this.onTabs = false; // true while the Scores/About tabs have focus
  }

  BrowseScreen.prototype.setHint = function () {
    if (!this.app) return;
    var cur = this.focus.current();
    this.detail.setHint(this.onTabs
      ? "Left and Right to switch, Down to go back"
      : cur && !cur.data ? "OK to open " + this.app.name
      : "OK to watch, hold OK to score, Up for " + (this.detail.view === "scores" ? "About" : "Scores"));
  };

  // Up from the top row puts focus on the tabs; Down takes it back to the title.
  BrowseScreen.prototype.enterTabs = function (on) {
    var cur = this.focus.active;
    if (on && !cur) return;
    this.onTabs = on;
    this.detail.focusTabs(on);
    if (cur) cur.node.classList.toggle("is-focused", !on);
    this.setHint();
  };

  // Recommendations say why they're here ("Because you liked ..."); others name the service.
  BrowseScreen.prototype.label = function (t) { return (t && t.reason) || (this.app ? this.app.name : ""); };

  BrowseScreen.prototype.open = function (app) {
    var self = this;
    this.app = app;
    this.focus = new Home.Focus({ onChange: function (item, row, col) { self.onFocus(item, row, col); } });
    this.onTabs = false;
    this.detail.focusTabs(false);
    this.setHint();
    this.track.textContent = "";
    this.track.style.transform = "";
    this.detail.stop();
    this.detail.setFacts(null);

    var shelves = Home.catalog.rows.map(function (def) {
      var section = el("section", "shelf");
      section.appendChild(el("h2", "shelf-name", def.name));
      var list = el("ul", "cards");
      section.appendChild(list);
      var note = el("p", "shelf-note", "Loading");
      section.appendChild(note);
      self.track.appendChild(section);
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
        self.offerApp(shelf, r);
      });
    });
  };

  // A row that didn't load still gets you into its service: its note carries an
  // "Open <service>" button that takes the place of a title.
  BrowseScreen.prototype.offerApp = function (shelf, r) {
    var self = this;
    var button = el("button", "utility", "Open " + this.app.name);
    button.type = "button";
    button.addEventListener("click", function () { self.focus.focus(r, 0); self.select(); });
    shelf.note.appendChild(button);
    var rows = this.focus.rows.slice();
    rows[r] = [{ node: button, data: null }];
    this.focus.setRows(rows);
    this.focusTop();
  };

  // Rows load in any order. Until you move, focus sits on the topmost row with something in it.
  BrowseScreen.prototype.focusTop = function () {
    if (this.touched) return;
    for (var top = 0; top < this.focus.rows.length; top++) if (this.focus.focus(top, 0)) break;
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
    // A row with nothing in it (Continue watching before you've opened anything from
    // here) isn't shown, so Down goes straight to the next row you can see.
    shelf.note.hidden = true;
    shelf.section.hidden = !items.length;
    var rows = this.focus.rows.slice();
    rows[r] = items;
    this.focus.setRows(rows);
    this.focusTop();
  };

  BrowseScreen.prototype.onFocus = function (item, row, col) {
    // Keep the focused row at the top of the shelf area and the card in view.
    var shelf = this.shelves[row];
    this.track.style.transform = "translateY(" + -shelf.section.offsetTop + "px)";
    var shift = Math.max(0, col - 3) * CARD_STEP;
    shelf.list.style.transform = "translateX(" + -shift + "px)";
    if (item.data) this.detail.show(item.data, this.label(item.data), TRAILER_DELAY);
    else { this.detail.show(null, "", 0); this.setHint(); } // the "Open <service>" button
  };

  BrowseScreen.prototype.clearStage = function () { this.detail.clearStage(); };

  // A trailer finished (or the title has none): move right to the next title, whose
  // trailer starts after TRAILER_DELAY, so trailers keep playing while you watch. At
  // the end of a row it carries on at the start of the next row, then back to the top.
  // Any key cancels it.
  BrowseScreen.prototype.trailerEnded = function () {
    var self = this;
    if (this.router.screen !== this || this.onTabs || !document.getElementById("rate").hidden) return;
    var token = this.detail.token;
    var playing = this.detail.n.trailer.querySelector("iframe");
    this.detail.fadeTrailer();
    clearTimeout(this.advanceTimer);
    this.advanceTimer = setTimeout(function () {
      if (token !== self.detail.token || self.router.screen !== self) return;
      self.advance();
    }, playing ? FADE_MS : NO_TRAILER_WAIT);
  };

  BrowseScreen.prototype.advance = function () {
    if (this.focus.horizontal(1)) return;
    var rows = this.focus.rows;
    for (var step = 1; step <= rows.length; step++) {
      var r = (this.focus.row + step) % rows.length;
      if (rows[r] && rows[r].length) { this.focus.focus(r, 0); return; }
    }
  };

  BrowseScreen.prototype.select = function () {
    var item = this.focus.current();
    if (!item) return;
    if (!item.data) { this.router.openApp(this.app); return; } // a row that didn't load
    Home.catalog.remember(item.data, this.app);
    this.router.watch(this.app, item.data);
  };

  // Hold OK: score the focused title without opening it.
  BrowseScreen.prototype.score = function () {
    var item = this.focus.current();
    if (!item || !item.data) return;
    var self = this;
    var title = item.data;
    this.detail.clearStage(); // quiet while the sheet is up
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
    clearTimeout(this.advanceTimer); // you're driving: no moving on by itself
    if (k === "left" || k === "right" || k === "up" || k === "down") this.touched = true;
    if (this.onTabs) {
      switch (k) {
        case "left": this.detail.setView("scores"); break;
        case "right": this.detail.setView("about"); break;
        case "ok": this.detail.toggleView(); break;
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
    clearTimeout(this.advanceTimer);
    this.node.hidden = true;
    this.app = null;
    this.detail.stop();
  };

  Home.BrowseScreen = BrowseScreen;
})();
