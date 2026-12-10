// The score sheet: "How was <title>?" with five stars. Left/Right (or 1-5)
// picks, OK saves, Back closes without saving.
(function () {
  "use strict";
  var Home = window.Home;
  var el = Home.el;

  function RateSheet() {
    this.node = document.getElementById("rate");
    this.question = document.getElementById("rate-question");
    this.context = document.getElementById("rate-context");
    this.starsNode = document.getElementById("rate-stars");
    this.label = document.getElementById("rate-label");
    this.open = false;
    this.stars = [];
    var self = this;
    for (var i = 1; i <= 5; i++) {
      var s = el("li", "rate-star", "★");
      s.dataset.value = String(i);
      (function (value) {
        s.addEventListener("mouseenter", function () { self.pick(value); });
        s.addEventListener("click", function () { self.pick(value); self.save(); });
      })(i);
      this.starsNode.appendChild(s);
      this.stars.push(s);
    }
  }

  var WORDS = ["", "Didn't like it", "It was OK", "Liked it", "Really liked it", "Loved it"];

  // options: { title, appId, appName, source: "browsing" | "after-watching", onDone(entry|null) }
  RateSheet.prototype.show = function (options) {
    this.options = options;
    var t = options.title;
    var existing = Home.ratings.get(t);
    this.question.textContent = options.source === "after-watching" ? "How was " + t.title + "?" : "Score " + t.title;
    this.context.textContent = existing
      ? "You gave it " + existing.stars + (existing.stars === 1 ? " star" : " stars") + ". Pick again to change it."
      : options.source === "after-watching"
        ? "You opened it on " + options.appName + ". Press Back to skip."
        : "Only score what you've seen. Press Back to cancel.";
    this.pick(existing ? existing.stars : 3);
    this.node.hidden = false;
    this.open = true;
  };

  RateSheet.prototype.pick = function (value) {
    this.value = Math.max(1, Math.min(5, value));
    var v = this.value;
    this.stars.forEach(function (s, i) { s.classList.toggle("is-on", i < v); });
    this.label.textContent = v + (v === 1 ? " star: " : " stars: ") + WORDS[v];
  };

  RateSheet.prototype.close = function (entry) {
    this.node.hidden = true;
    this.open = false;
    var done = this.options && this.options.onDone;
    this.options = null;
    if (done) done(entry || null);
  };

  RateSheet.prototype.save = function () {
    var o = this.options;
    var entry = Home.ratings.rate(o.title, this.value, o.source, o.appId);
    this.close(entry);
  };

  RateSheet.prototype.key = function (k, keyCode) {
    if (keyCode >= 49 && keyCode <= 53) { this.pick(keyCode - 48); return; } // number keys 1-5
    switch (k) {
      case "left": this.pick(this.value - 1); break;
      case "right": this.pick(this.value + 1); break;
      case "ok": this.save(); break;
      case "back": this.close(null); break;
    }
  };

  Home.RateSheet = RateSheet;
})();
