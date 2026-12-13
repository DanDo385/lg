// Search opens a specific title, unlike the app tiles which open shelves.
(function () {
  "use strict";
  var Home = window.Home;

  function TitleScreen(router) {
    var self = this;
    this.router = router;
    this.node = document.getElementById("title-page");
    this.detail = new Home.Detail(document.getElementById("title-stage"));
    this.detail.onEnded = function () {
      self.detail.fadeTrailer();
      self.artNote.hidden = !!self.detail.n.trailer.firstChild;
    };
    this.watch = document.getElementById("title-watch");
    this.list = document.getElementById("title-related");
    this.note = document.getElementById("title-related-note");
    this.watch.onclick = function () {
      Home.catalog.remember(self.title, self.app);
      self.pause();
      router.watch(self.app, self.title);
    };
    this.artNote = Home.el("span", "title-art-note", "Trailer preview unavailable");
    this.detail.n.media.prepend(this.artNote);
  }

  TitleScreen.prototype.open = function (app, title) {
    this.app = app;
    this.path = [title];
  };

  TitleScreen.prototype.show = function (restore) {
    var self = this;
    var title = this.title = this.path[this.path.length - 1];
    var visit = this.visit = {};
    this.node.hidden = false;
    this.watch.textContent = "Open " + this.app.name;
    this.watch.focus();
    this.resume();
    this.list.textContent = "";
    this.note.textContent = "Finding similar titles…";
    Home.catalog.related(title, this.app).then(function (titles) {
      if (visit !== self.visit) return;
      self.note.textContent = titles.length ? "" : "No similar titles found on this service.";
      titles.forEach(function (t) {
        var b = Home.el("button", "related-title", t.title);
        b.appendChild(Home.el("small", "", [t.type === "tv" ? "Series" : "Movie", t.year].filter(Boolean).join(" · ")));
        b.onclick = function () { self.path.push(t); self.show(); };
        self.list.appendChild(b);
        if (restore === t.key && document.activeElement === self.watch) b.focus();
      });
    }, function () {
      if (visit === self.visit) self.note.textContent = "Couldn't load similar titles.";
    });
  };

  TitleScreen.prototype.resume = function () {
    this.artNote.hidden = true;
    this.detail.show(this.title, this.app.name, 0);
  };
  TitleScreen.prototype.pause = function () { this.detail.stop(); };
  TitleScreen.prototype.hide = function () {
    this.visit = null;
    this.pause();
    this.node.hidden = true;
  };

  TitleScreen.prototype.key = function (k) {
    var a = document.activeElement;
    if (k === "back") {
      if (this.path.length > 1) this.show(this.path.pop().key);
      else this.router.returnToSearch();
    } else if (k === "ok" && this.node.contains(a) && a.tagName === "BUTTON") a.click();
    else if ((k === "right" || k === "down") && a === this.watch && this.list.firstChild) this.list.firstChild.focus();
    else if (this.list.contains(a)) {
      if (k === "left") this.watch.focus();
      if (k === "up") (a.previousElementSibling || this.watch).focus();
      if (k === "down" && a.nextElementSibling) a.nextElementSibling.focus();
    }
  };

  Home.TitleScreen = TitleScreen;
})();