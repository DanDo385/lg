(function () {
  "use strict";
  var Home = window.Home;

  function SearchScreen(router) {
    var self = this;
    this.router = router;
    this.node = document.getElementById("search");
    this.field = document.getElementById("search-query");
    this.results = document.getElementById("search-results");
    this.note = document.getElementById("search-note");
    this.more = document.getElementById("search-more");
    this.token = 0;
    this.node.querySelector("form").addEventListener("submit", function (e) {
      e.preventDefault();
      self.reset();
      if (self.field.value.trim()) self.load(1);
    });
    this.field.addEventListener("input", function () { self.reset(); });
    this.more.addEventListener("click", function () { self.load(self.page); });
  }

  SearchScreen.prototype.reset = function () {
    this.token++;
    this.selected = null;
    this.results.textContent = "";
    this.more.hidden = true;
    this.note.textContent = "Enter a title, then press Search.";
  };

  SearchScreen.prototype.show = function () {
    this.node.hidden = false;
    (this.selected || this.field).focus();
  };

  SearchScreen.prototype.hide = function () {
    this.node.hidden = true;
  };

  SearchScreen.prototype.load = function (page) {
    var self = this;
    var token = ++this.token;
    this.field.blur(); // dismiss the TV keyboard so the results are visible
    this.more.hidden = true;
    this.note.textContent = "Searching your services…";
    this.note.focus();
    Home.catalog.search(this.field.value.trim(), page).then(function (data) {
      if (token !== self.token) return;
      var first;
      data.matches.forEach(function (match) {
        var title = match.title;
        var row = Home.el("li", "search-match");
        var name = Home.el("button", "search-title", title.title);
        name.onclick = function () { preview(match.apps[0], name); };
        row.appendChild(name);
        function preview(app, button) {
          self.selected = button;
          self.router.openTitle(app, title);
        }
        row.appendChild(Home.el("span", "search-meta", [title.type === "tv" ? "Series" : "Movie", title.year].filter(Boolean).join(" · ")));
        var services = Home.el("div", "search-services");
        match.apps.forEach(function (app) {
          var offer = match.labels && match.labels[app.id];
          var label = offer ? app.name + " · " + offer : app.name;
          var b = Home.el("button", "utility", label);
          b.setAttribute("aria-label", "Preview " + title.title + " on " + label);
          b.onclick = function () { preview(app, b); };
          if (!first) first = b;
          services.appendChild(b);
        });
        row.appendChild(services);
        self.results.appendChild(row);
      });
      self.page = page + 1;
      self.more.textContent = "More matches";
      self.more.hidden = !data.more;
      self.note.textContent = self.results.childElementCount ? "Choose a title or service to preview." :
        data.more ? "No matches on your services on this page. Try More matches." : "No matches on your services.";
      if (document.activeElement === self.note) (first || (data.more ? self.more : self.field)).focus();
    }, function () {
      if (token !== self.token) return;
      self.note.textContent = "Couldn’t check availability. Check your connection and try again.";
      self.page = page;
      self.more.textContent = "Try again";
      self.more.hidden = false;
      if (document.activeElement === self.note) self.more.focus();
    });
  };

  SearchScreen.prototype.key = function (k) {
    if (k === "back") { this.router.goHome(); return; }
    var a = document.activeElement;
    var buttons = this.results.querySelectorAll("button");
    if (k === "ok") { if (a.tagName === "BUTTON") a.click(); else this.field.focus(); return; }
    if (k === "right" || k === "left") {
      var next = k === "right" ? a.nextElementSibling : a.previousElementSibling;
      if (a.classList.contains("search-title") && k === "right") a.parentNode.querySelector(".search-services button").focus();
      else if (next && next.tagName === "BUTTON") next.focus();
      else if (k === "left" && a.parentNode.classList.contains("search-services")) a.closest("li").firstChild.focus();
      return;
    }
    if (k !== "down" && k !== "up") return;
    if (k === "down" && a === this.field && !buttons.length) {
      this.node.querySelector("[type=submit]").focus();
      return;
    }
    var row = a.closest(".search-match");
    var sibling = row && (k === "down" ? row.nextElementSibling : row.previousElementSibling);
    var target = sibling ? sibling.querySelector("button") : k === "up" ?
      (a === this.more && buttons.length ? buttons[buttons.length - 1] : this.field) :
      (!row && a !== this.more && buttons.length ? buttons[0] : !this.more.hidden ? this.more : null);
    if (target) target.focus();
  };

  Home.SearchScreen = SearchScreen;
})();