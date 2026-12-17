// Router: owns the screens, the remote's keys, the score sheet and the status line.
(function () {
  "use strict";
  var Home = window.Home;

  var KEYS = { 37: "left", 38: "up", 39: "right", 40: "down", 13: "ok", 461: "back", 8: "back", 27: "back" };
  var HOLD_MS = 600;                       // holding OK this long means "score it"
  var WATCH_KEY = "home.watching";         // the title opened last, for "How was it?"
  Home.WATCHED_MIN_MS = 10 * 60 * 1000;    // back sooner than this: you didn't watch it yet
  var statusTimer = null;

  var router = {
    screen: null,

    show: function (screen) {
      if (this.screen && this.screen !== screen) { this.screen.hide(); hideStatus(); }
      this.screen = screen;
      screen.show();
    },

    goHome: function () { this.show(home); },

    openSearch: function () { search.field.value = ""; search.reset(); this.show(search); },
    returnToSearch: function () { this.show(search); },
    openTitle: function (app, title) { titlePage.open(app, title); this.show(titlePage); },

    status: function (text, hideAfter) { showStatus(text, hideAfter); },

    openBrowse: function (app) {
      browse.open(app);
      this.show(browse);
    },

    openApp: function (app) {
      browse.clearStage(); // stop any trailer audio before the app takes over
      home.pause();
      showStatus("Opening " + app.name);
      Home.launchApp(app.id).then(hideStatus).catch(function (err) {
        if (err && err.preview) showStatus("Preview: on the TV this opens " + app.name, 2400);
        else showStatus(app.name + " didn't open. Check that it is still installed.", 5000);
      });
    },

    // Open a title's service and remember it, so coming back asks how it was.
    watch: function (app, title) {
      Home.store.set(WATCH_KEY, { title: title, appId: app.id, appName: app.name, at: Date.now() });
      this.openApp(app);
    },

    askScore: function (options) {
      var done = options.onDone;
      options.onDone = function (entry) {
        if (entry && !options.quietSave) showStatus("Saved: " + entry.score + "/10 for " + entry.title, 2500);
        if (done) done(entry);
      };
      sheet.show(options);
    },
  };

  // Back from watching something: ask how it was, if enough time has passed.
  function checkWatched() {
    var w = Home.store.get(WATCH_KEY);
    if (!w || sheet.open) return;
    Home.store.set(WATCH_KEY, null);
    if (Date.now() - w.at < Home.WATCHED_MIN_MS) return;
    router.askScore({ title: w.title, appId: w.appId, appName: w.appName, source: "after-watching",
      onDone: function () {
        if (router.screen === browse) browse.focus.refresh();
        if (router.screen === titlePage) titlePage.resume();
        if (router.screen === home) home.loadPicks();
      } });
  }

  function showStatus(text, hideAfter) {
    var node = document.getElementById("status");
    node.textContent = text;
    node.hidden = false;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(hideStatus, hideAfter || 4000);
  }

  function hideStatus() {
    clearTimeout(statusTimer);
    document.getElementById("status").hidden = true;
  }

  var home = new Home.HomeScreen(router);
  var browse = new Home.BrowseScreen(router);
  var search = new Home.SearchScreen(router);
  var titlePage = new Home.TitleScreen(router);
  var sheet = new Home.RateSheet();
  router.show(home);

  function dispatch(k, keyCode) {
    if (sheet.open) sheet.key(k, keyCode);
    else if (router.screen && k) router.screen.key(k);
    else if (router.screen && keyCode >= 48 && keyCode <= 57) router.screen.key("number", keyCode - 48 || 10);
  }

  // OK acts on release: a short press is "ok", a hold is "hold". Other keys act on press.
  var okTimer = null;
  var okHeld = false;
  document.addEventListener("keydown", function (e) {
    var k = KEYS[e.keyCode];
    // Leave native text editing and form submission to the TV keyboard.
    if (!sheet.open && e.target === search.field &&
        (e.isComposing || (e.keyCode !== 461 && e.keyCode !== 27 && k !== "down"))) return;
    var isNumber = e.keyCode >= 48 && e.keyCode <= 57; // 1-9, and 0 for 10, on the score sheet
    if (!k && !isNumber) return;
    e.preventDefault();
    if (k === "ok") {
      if (e.repeat || okTimer || okHeld) return;
      okTimer = setTimeout(function () {
        okTimer = null;
        okHeld = true;
        dispatch("hold", e.keyCode);
      }, HOLD_MS);
      return;
    }
    dispatch(k, e.keyCode);
  });
  document.addEventListener("keyup", function (e) {
    if (KEYS[e.keyCode] !== "ok") return;
    e.preventDefault();
    if (okHeld) { okHeld = false; return; } // the hold already acted
    if (okTimer) { clearTimeout(okTimer); okTimer = null; dispatch("ok", e.keyCode); }
  });

  // webOS relaunches a running app instead of reloading it.
  document.addEventListener("webOSRelaunch", function () {
    hideStatus(); checkWatched(); Home.ratings.sync(); checkClock();
    if (router.screen === home && !sheet.open) home.refreshPicks();
  });
  // Leaving the app (another app opened, TV off): silence the trailer.
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      browse.clearStage(); home.pause();
      if (router.screen === titlePage) titlePage.pause();
      return;
    }
    checkWatched();
    Home.ratings.sync();
    if (router.screen === browse && !sheet.open) browse.focus.refresh(); // bring the trailer back
    if (router.screen === titlePage && !sheet.open) titlePage.resume();
    if (router.screen === home && !sheet.open) home.refreshPicks(); // picks with your latest scores
  });

  // A TV that came back with a wrong clock can't reach any HTTPS site, so the launcher
  // looks broken. Say why, and how to fix it, until a key or a screen change clears it.
  function checkClock() {
    Home.ratings.clockWrong().then(function (wrong) {
      // One line, so it sits above the clock.
      if (wrong) showStatus("Clock is wrong, so trailers can't load. Set the date in Settings, Time & Date", 20000);
    });
  }

  checkWatched(); // the app may have been closed while you watched
  Home.ratings.sync();
  checkClock();

  Home.router = router; // for smoke tests
  Home.sheet = sheet;
  Home.checkWatched = checkWatched;
})();
