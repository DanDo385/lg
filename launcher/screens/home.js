// The home screen. The left three quarters hold the clock, the app tiles and
// Settings. The right quarter lists the top picks across every service. Resting
// on a pick for a couple of seconds turns the left side into that pick's
// trailer, scores and description, while the list stays usable.
(function () {
  "use strict";
  var Home = window.Home;
  var el = Home.el;
  var COLUMNS = 4;
  var FOCUS_KEY = "home.focus.v2"; // search is now row zero, above the tiles
  var LIST_KEY = "home.list";  // which list on the right you chose last
  var PICKS = 30;             // how many picks the list holds
  var PREVIEW_DELAY = 2000;   // ms on a pick before its preview takes over the left side
  var NEW_FOR = 15000;   // ms the "New" tag stays on picks that came in after a score
  var END_WAIT = 3000;   // ms on the backdrop after a pick's trailer ends, before moving on
  var FADE_MS = 600;     // the preview's fade out (and in), as in style.css
  var TRAILER_DELAY = 900;    // ms before the trailer starts once the preview is open
  var KEEP_ABOVE = 2;         // picks kept visible above the focused one while scrolling

  var DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July",
    "August", "September", "October", "November", "December"];

  function HomeScreen(router) {
    var self = this;
    this.router = router;
    this.node = document.getElementById("home");
    this.main = document.getElementById("home-main");
    this.preview = document.getElementById("home-preview");
    this.nameNode = document.getElementById("focused-name");
    this.picksNode = document.getElementById("picks");
    this.picksList = document.getElementById("picks-list");
    this.picksNote = document.getElementById("picks-note");
    this.picksHint = document.getElementById("picks-hint");
    this.picksHead = document.getElementById("picks-head");
    this.picksTabs = document.getElementById("picks-tabs");
    this.lists = Home.catalog.lists;
    var savedList = Home.store.get(LIST_KEY);
    this.list = 0;
    this.lists.forEach(function (l, i) { if (l.id === savedList) self.list = i; });
    this.zone = "apps";       // "apps" (tiles and Settings), "tabs" (the list switcher) or "picks" (the list)
    this.picks = [];          // [{ title, app, node }]
    this.pick = 0;            // focused pick
    this.picksSig = "";
    this.picksToken = 0;
    this.previewing = false;
    this.previewTimer = null;
    this.detail = new Home.Detail(this.preview, { short: true });
    this.detail.onView = function () { self.setHints(); };
    this.detail.onEnded = function () { self.trailerEnded(); };
    this.focus = new Home.Focus({
      sameColumnVertically: true,
      onChange: function (item, row, col) {
        self.nameNode.textContent = item.node.classList.contains("tile") ? item.data.name : "";
        Home.store.set(FOCUS_KEY, { row: row, col: col });
      },
    });
    this.render();
    this.renderTabs();
    this.tick();
    var saved = Home.store.get(FOCUS_KEY);
    if (!saved || !this.focus.focus(saved.row, saved.col)) this.focus.focus(1, 0);
    this.setHints();
    this.loadPicks();
  }

  HomeScreen.prototype.render = function () {
    var self = this;
    var grid = document.getElementById("grid");
    var utilList = document.getElementById("utilities");
    var rows = [];

    (window.HOME_APPS || []).forEach(function (app, i) {
      var li = el("li", "tile");
      if (app.bg) li.style.background = app.bg;
      var img = el("img");
      img.src = app.icon;
      img.alt = "";
      li.appendChild(img);
      li.setAttribute("aria-label", app.name);
      li.dataset.app = app.id;
      grid.appendChild(li);
      var r = Math.floor(i / COLUMNS);
      (rows[r] = rows[r] || []).push({ node: li, data: app });
    });

    var utilRow = (window.HOME_UTILITIES || []).map(function (u) {
      var li = el("li", "utility", u.name);
      li.dataset.app = u.id;
      utilList.appendChild(li);
      return { node: li, data: u };
    });
    rows.unshift([{ node: document.getElementById("open-search"), data: null }]);
    rows.push(utilRow);

    this.focus.setRows(rows);

    // Magic Remote pointer: hovering focuses, clicking opens.
    rows.forEach(function (row, r) {
      row.forEach(function (item, c) {
        // A preview can reveal a tile underneath a stationary pointer. Only
        // actual pointer movement should take focus away from the D-pad.
        item.node.addEventListener("mousemove", function () {
          if (self.router.screen !== self) return;
          self.toApps();
          self.focus.focus(r, c);
        });
        item.node.addEventListener("click", function () { self.toApps(); self.focus.focus(r, c); self.select(); });
      });
    });
  };

  // ---------- the lists on the right: For you, Trending, Critics ----------

  HomeScreen.prototype.renderTabs = function () {
    var self = this;
    this.picksTabs.textContent = "";
    this.tabNodes = this.lists.map(function (l, i) {
      var t = el("span", "picks-tab", l.tab);
      t.setAttribute("role", "tab");
      t.addEventListener("mousemove", function () { if (self.router.screen === self) self.toTabs(); });
      t.addEventListener("click", function () { self.toTabs(); self.switchList(i); });
      self.picksTabs.appendChild(t);
      return t;
    });
    this.markTabs();
  };

  HomeScreen.prototype.markTabs = function () {
    var self = this;
    this.tabNodes.forEach(function (t, i) {
      t.classList.toggle("is-on", i === self.list);
      t.setAttribute("aria-selected", String(i === self.list));
    });
    this.picksHead.textContent = this.lists[this.list].name;
  };

  HomeScreen.prototype.switchList = function (i) {
    if (i < 0 || i >= this.lists.length || i === this.list) return false;
    this.list = i;
    Home.store.set(LIST_KEY, this.lists[i].id);
    this.markTabs();
    this.closePreview();
    this.picks = [];
    this.pick = 0;
    this.picksSig = null; // a different list: nothing in it is "New"
    this.picksList.textContent = "";
    this.picksList.style.transform = "";
    this.picksNote.textContent = "Loading";
    this.picksNote.hidden = false;
    this.loadPicks();
    this.setHints();
    return true;
  };

  HomeScreen.prototype.toTabs = function () {
    this.closePreview();
    if (this.zone === "tabs") return;
    if (this.zone === "apps" && this.focus.active) this.focus.active.node.classList.remove("is-focused");
    var p = this.picks[this.pick];
    if (p) p.node.classList.remove("is-focused");
    this.zone = "tabs";
    this.picksNode.classList.add("is-active");
    this.picksTabs.classList.add("is-focused");
    this.setHints();
  };

  // ---------- the picks ----------

  // Resolves to what changed: { added: titles new to the list, reordered: bool },
  // or null when a newer load took over.
  // markNew: tag titles that weren't listed before (after you score something).
  HomeScreen.prototype.loadPicks = function (markNew) {
    var self = this;
    var token = ++this.picksToken;
    var list = this.lists[this.list];
    return list.load(PICKS).then(function (items) {
      return token === self.picksToken ? self.setPicks(items, markNew) : null;
    }).catch(function () {
      if (token !== self.picksToken || self.picks.length) return null;
      self.picksNote.textContent = list.empty;
      self.picksNote.hidden = false;
    });
  };

  HomeScreen.prototype.setPicks = function (list, markNew) {
    var self = this;
    var sig = list.map(function (p) { return p.app.id + "/" + p.title.key; }).join(",");
    if (sig === this.picksSig) return { added: [], reordered: false }; // unchanged: leave it (and your place) alone
    var oldOrder = this.picks.map(function (p) { return p.title.key; });
    var hadList = this.picksSig != null;
    this.picksSig = sig;
    var before = this.picks[this.pick];
    var keep = before ? before.title.key : null;
    var added = [];
    clearTimeout(this.newTimer);

    this.picksList.textContent = "";
    this.picks = list.map(function (p, i) {
      var li = el("li", "pick");
      var art = el("div", "pick-art");
      if (p.title.backdrop) {
        var img = el("img");
        img.src = p.title.backdrop;
        img.alt = "";
        img.loading = "lazy";
        art.appendChild(img);
      }
      li.appendChild(art);
      var text = el("div", "pick-text");
      text.appendChild(el("p", "pick-title", p.title.title));
      var service = el("p", "pick-service", p.app.name);
      if (hadList && oldOrder.indexOf(p.title.key) < 0) {
        added.push(p.title);
        if (markNew) {
          li.classList.add("is-new");
          service.insertBefore(el("span", "pick-new", "New"), service.firstChild);
        }
      }
      text.appendChild(service);
      li.appendChild(text);
      li.addEventListener("mousemove", function () {
        if (self.router.screen === self && (self.zone !== "picks" || self.pick !== i)) self.toPicks(i);
      });
      li.addEventListener("click", function () { self.toPicks(i); self.watch(); });
      self.picksList.appendChild(li);
      return { title: p.title, app: p.app, node: li };
    });

    this.picksNote.textContent = this.lists[this.list].empty;
    this.picksNote.hidden = this.picks.length > 0;
    this.setHints();

    // "New" tags fade after a while; the list itself stays.
    if (added.length) this.newTimer = setTimeout(function () {
      Array.prototype.forEach.call(self.picksList.querySelectorAll(".pick-new"), function (n) { n.remove(); });
      Array.prototype.forEach.call(self.picksList.querySelectorAll(".is-new"), function (n) { n.classList.remove("is-new"); });
    }, NEW_FOR);
    var kept = this.picks.map(function (p) { return p.title.key; }).filter(function (k) { return oldOrder.indexOf(k) >= 0; });
    var reordered = kept.join() !== oldOrder.filter(function (k) { return kept.indexOf(k) >= 0; }).join();
    var result = { added: added, reordered: reordered };

    // Stay on the same title if it's still listed, otherwise at the same place.
    var at = Math.min(this.pick, Math.max(0, this.picks.length - 1));
    if (keep) this.picks.forEach(function (p, i) { if (p.title.key === keep) at = i; });
    this.pick = at;
    if (this.zone !== "picks") return result;
    if (!this.picks.length) { this.toApps(); return result; }
    this.focusPick(at, true);
    return result;
  };

  // Focus a pick. The preview opens once you've rested on one for PREVIEW_DELAY;
  // while it's open, it follows the focus.
  HomeScreen.prototype.focusPick = function (i, rebuilt) {
    var self = this;
    if (!this.picks.length) return false;
    i = Math.max(0, Math.min(this.picks.length - 1, i));
    var moved = i !== this.pick || rebuilt;
    var old = this.picks[this.pick];
    if (old && old.node) old.node.classList.remove("is-focused");
    this.pick = i;
    var p = this.picks[i];
    p.node.classList.add("is-focused");
    this.scrollPicks();

    if (this.previewing) {
      if (moved && this.detail.title !== p.title) this.detail.show(p.title, this.pickLabel(p), TRAILER_DELAY);
      return true;
    }
    clearTimeout(this.previewTimer);
    this.previewTimer = setTimeout(function () { self.openPreview(); }, PREVIEW_DELAY);
    return true;
  };

  HomeScreen.prototype.scrollPicks = function () {
    var p = this.picks[this.pick];
    if (!p) return;
    var windowHeight = this.picksList.parentNode.clientHeight;
    var step = p.node.offsetHeight + 10; // row height + gap, as in style.css
    var max = Math.max(0, this.picksList.scrollHeight - windowHeight);
    var y = Math.max(0, Math.min(max, p.node.offsetTop - KEEP_ABOVE * step));
    this.picksList.style.transform = "translateY(" + -y + "px)";
  };

  HomeScreen.prototype.pickLabel = function (p) {
    var why = p.title.reason;
    return why ? p.app.name + ", " + why.charAt(0).toLowerCase() + why.slice(1) : p.app.name;
  };

  HomeScreen.prototype.openPreview = function () {
    var p = this.picks[this.pick];
    if (!p || this.zone !== "picks" || this.router.screen !== this) return;
    this.previewing = true;
    this.main.hidden = true;
    this.preview.hidden = false;
    this.detail.show(p.title, this.pickLabel(p), 0); // you've already waited
    this.setHints();
  };

  // A pick's trailer finished: wait END_WAIT on the backdrop, fade the preview out,
  // move down to the next pick (back to the top after the last) and fade in to play
  // its trailer. Any key cancels this.
  HomeScreen.prototype.trailerEnded = function () {
    var self = this;
    if (!this.previewing || this.zone !== "picks" || this.router.screen !== this || this.picks.length < 2) return;
    var token = this.detail.token;
    this.detail.fadeTrailer();
    this.cancelAdvance();
    this.advanceTimer = setTimeout(function () {
      if (token !== self.detail.token || !self.previewing) return;
      self.preview.classList.add("is-fading");
      self.advanceTimer = setTimeout(function () {
        if (token !== self.detail.token || !self.previewing) { self.preview.classList.remove("is-fading"); return; }
        self.focusPick((self.pick + 1) % self.picks.length);
        self.preview.classList.remove("is-fading");
      }, FADE_MS);
    }, END_WAIT);
  };

  HomeScreen.prototype.cancelAdvance = function () {
    clearTimeout(this.advanceTimer);
    this.preview.classList.remove("is-fading");
  };

  HomeScreen.prototype.closePreview = function () {
    clearTimeout(this.previewTimer);
    this.cancelAdvance();
    if (!this.previewing) return;
    this.previewing = false;
    this.detail.stop();
    this.detail.title = null;
    this.preview.hidden = true;
    this.main.hidden = false;
    this.setHints();
  };

  // ---------- moving between the two sides ----------

  HomeScreen.prototype.toPicks = function (i) {
    if (!this.picks.length) { this.toTabs(); return true; } // still loading, or empty: the list switcher
    if (this.zone !== "picks") {
      if (this.zone === "apps" && this.focus.active) this.focus.active.node.classList.remove("is-focused");
      this.picksTabs.classList.remove("is-focused");
      this.zone = "picks";
      this.picksNode.classList.add("is-active");
    }
    this.focusPick(i == null ? this.pick : i, i == null);
    this.setHints();
    return true;
  };

  HomeScreen.prototype.toApps = function () {
    this.closePreview();
    if (this.zone === "apps") return;
    this.zone = "apps";
    var p = this.picks[this.pick];
    if (p) p.node.classList.remove("is-focused");
    this.picksTabs.classList.remove("is-focused");
    this.picksNode.classList.remove("is-active");
    if (this.focus.active) this.focus.active.node.classList.add("is-focused");
    this.setHints();
  };

  HomeScreen.prototype.setHints = function () {
    if (this.zone === "apps") {
      this.picksHint.textContent = this.picks.length ? "Right to browse these" : "";
      return;
    }
    if (this.zone === "tabs") {
      this.picksHint.textContent = "Left and Right switch lists, Down to browse";
      return;
    }
    this.picksHint.textContent = "Hold OK to score, Up for other lists";
    this.detail.setHint("OK to watch, hold OK to score");
  };

  // ---------- actions ----------

  HomeScreen.prototype.select = function () {
    var item = this.focus.current();
    if (!item) return;
    var app = item.data;
    if (!app) this.router.openSearch();
    else if (app.providers) this.router.openBrowse(app);
    else this.router.openApp(app);
  };

  HomeScreen.prototype.watch = function () {
    var p = this.picks[this.pick];
    if (!p) return;
    this.closePreview();
    Home.catalog.remember(p.title, p.app);
    this.router.watch(p.app, p.title);
  };

  // Hold OK (or press a number) on a pick: score it without opening it. The list
  // stays put (the title just shows your score); the picks are recalculated with
  // it the next time the home screen opens, when new suggestions are tagged "New".
  HomeScreen.prototype.score = function (start) {
    var self = this;
    var p = this.picks[this.pick];
    if (!p) return;
    clearTimeout(this.previewTimer);
    this.detail.clearStage(); // quiet while the sheet is up
    this.router.askScore({
      title: p.title,
      appId: p.app.id,
      appName: p.app.name,
      source: "browsing",
      start: start,
      quietSave: true,
      onDone: function (entry) {
        if (self.router.screen !== self) return;
        if (self.previewing && self.detail.title === p.title) {
          self.detail.showYours();
          if (!entry) self.detail.show(p.title, self.pickLabel(p), TRAILER_DELAY); // cancelled: carry on
        } else if (self.zone === "picks") {
          self.focusPick(self.pick, true);
        }
        if (entry) self.scored(p, entry);
      },
    });
  };

  HomeScreen.prototype.scored = function (p, entry) {
    this.picksDirty = true;
    var service = p.node.querySelector(".pick-service");
    var chip = service.querySelector(".pick-score") || service.insertBefore(el("span", "pick-score"), service.firstChild);
    chip.textContent = entry.score + "/10";
    p.node.classList.add("is-scored");
    this.router.status("Saved " + entry.score + "/10 for " + entry.title + ". Your picks update next time.", 3500);
  };

  HomeScreen.prototype.key = function (k, value) {
    this.cancelAdvance(); // you're driving: no moving on by itself
    if (this.zone === "tabs") {
      switch (k) {
        case "left": if (!this.switchList(this.list - 1)) this.toApps(); break;
        case "right": this.switchList(this.list + 1); break;
        case "down": case "ok": if (this.picks.length) this.toPicks(0); break;
        case "back": this.toApps(); break;
      }
      return;
    }
    if (this.zone === "picks") {
      switch (k) {
        case "up": if (this.pick === 0) this.toTabs(); else this.focusPick(this.pick - 1); break;
        case "down": this.focusPick(this.pick + 1); break;
        case "left": this.toApps(); break;
        case "right": break;
        case "ok": this.watch(); break;
        case "hold": this.score(); break;
        case "number": this.score(value); break;
        case "back": if (this.previewing) this.closePreview(); else this.toApps(); break;
      }
      return;
    }
    switch (k) {
      case "left": this.focus.horizontal(-1); break;
      case "right": if (!this.focus.horizontal(1)) this.toPicks(); break;
      case "up": this.focus.vertical(-1); break;
      case "down": this.focus.vertical(1); break;
      case "ok": this.select(); break;
      case "back": break; // this is home: Back has nowhere to go
    }
  };

  HomeScreen.prototype.show = function () {
    this.node.hidden = false;
    this.refreshPicks();
  };

  // Recalculate with any new scores (on coming back to the home screen, or to the
  // launcher from an app). Titles that come in are tagged "New" if you scored
  // something here; otherwise it's a routine refresh.
  HomeScreen.prototype.refreshPicks = function () {
    var markNew = this.picksDirty;
    this.picksDirty = false;
    return this.loadPicks(markNew);
  };

  HomeScreen.prototype.hide = function () {
    this.closePreview();
    this.node.hidden = true;
  };

  // Leaving the app (another app opened, TV off): silence the preview.
  HomeScreen.prototype.pause = function () { this.closePreview(); };

  HomeScreen.prototype.tick = function () {
    var self = this;
    var d = new Date();
    var h = d.getHours();
    var m = d.getMinutes();
    document.getElementById("time").textContent = ((h % 12) || 12) + ":" + (m < 10 ? "0" : "") + m;
    document.getElementById("period").textContent = h < 12 ? "am" : "pm";
    document.getElementById("date").textContent = DAYS[d.getDay()] + ", " + MONTHS[d.getMonth()] + " " + d.getDate();
    setTimeout(function () { self.tick(); }, (60 - d.getSeconds()) * 1000 - d.getMilliseconds() + 50);
  };

  Home.HomeScreen = HomeScreen;
})();
