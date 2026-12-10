// The home screen: clock, app tiles, utility row.
(function () {
  "use strict";
  var Home = window.Home;
  var el = Home.el;
  var COLUMNS = 6;
  var FOCUS_KEY = "home.focus";

  var DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July",
    "August", "September", "October", "November", "December"];

  function HomeScreen(router) {
    this.router = router;
    this.node = document.getElementById("home");
    this.nameNode = document.getElementById("focused-name");
    var self = this;
    this.focus = new Home.Focus({
      sameColumnVertically: true,
      onChange: function (item, row, col) {
        self.nameNode.textContent = item.node.classList.contains("tile") ? item.data.name : "";
        Home.store.set(FOCUS_KEY, { row: row, col: col });
      },
    });
    this.render();
    this.tick();
    var saved = Home.store.get(FOCUS_KEY);
    if (!saved || !this.focus.focus(saved.row, saved.col)) this.focus.focus(0, 0);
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
    if (utilRow.length) rows.push(utilRow);

    this.focus.setRows(rows);

    // Magic Remote pointer: hovering focuses, clicking opens.
    rows.forEach(function (row, r) {
      row.forEach(function (item, c) {
        item.node.addEventListener("mouseenter", function () { if (self.router.screen === self) self.focus.focus(r, c); });
        item.node.addEventListener("click", function () { self.focus.focus(r, c); self.select(); });
      });
    });
  };

  HomeScreen.prototype.select = function () {
    var item = this.focus.current();
    if (!item) return;
    var app = item.data;
    if (app.providers) this.router.openBrowse(app);
    else this.router.openApp(app);
  };

  HomeScreen.prototype.key = function (k) {
    switch (k) {
      case "left": this.focus.horizontal(-1); break;
      case "right": this.focus.horizontal(1); break;
      case "up": this.focus.vertical(-1); break;
      case "down": this.focus.vertical(1); break;
      case "ok": this.select(); break;
      case "back": break; // this is home: Back has nowhere to go
    }
  };

  HomeScreen.prototype.show = function () { this.node.hidden = false; };
  HomeScreen.prototype.hide = function () { this.node.hidden = true; };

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
