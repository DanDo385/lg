// The score sheet: "How was <title>?" with a 1-10 scale in half points. Left/Right
// move half a point (7.5 fills seven boxes and half the eighth), the number keys
// pick whole scores (0 for 10), OK saves, Back closes without saving.
(function () {
  "use strict";
  var Home = window.Home;
  var el = Home.el;
  var MAX = 10;
  var START = 6; // where the marker starts for a title you haven't scored

  var WORDS = ["", "Awful", "Very bad", "Bad", "Not for me", "Mixed",
    "Decent", "Good", "Really good", "Great", "A favorite"];

  function RateSheet() {
    this.node = document.getElementById("rate");
    this.question = document.getElementById("rate-question");
    this.context = document.getElementById("rate-context");
    this.scale = document.getElementById("rate-scale");
    this.label = document.getElementById("rate-label");
    this.open = false;
    this.steps = [];
    var self = this;
    for (var i = 1; i <= MAX; i++) {
      var s = el("li", "rate-step", String(i));
      (function (value) {
        s.addEventListener("mouseenter", function () { self.pick(value); });
        s.addEventListener("click", function () { self.pick(value); self.save(); });
      })(i);
      this.scale.appendChild(s);
      this.steps.push(s);
    }
  }

  // options: { title, appId, appName, source: "browsing" | "after-watching", onDone(entry|null) }
  RateSheet.prototype.show = function (options) {
    this.options = options;
    var t = options.title;
    var existing = Home.ratings.get(t);
    this.question.textContent = options.source === "after-watching" ? "How was " + t.title + "?" : "Score " + t.title;
    this.context.textContent = existing
      ? "You gave it " + existing.score + "/10. Pick again to change it."
      : options.source === "after-watching"
        ? "You opened it on " + options.appName + ". Press Back to skip."
        : "Only score what you've seen. Press Back to cancel.";
    this.pick(options.start || (existing ? existing.score : START));
    this.node.hidden = false;
    this.open = true;
  };

  RateSheet.prototype.pick = function (value) {
    this.value = Math.max(1, Math.min(MAX, Math.round(value * 2) / 2));
    var v = this.value;
    this.steps.forEach(function (s, i) {
      var n = i + 1;
      s.classList.toggle("is-on", n <= v);
      s.classList.toggle("is-half", n === v + 0.5);
      s.classList.toggle("is-picked", n === Math.ceil(v));
    });
    this.label.textContent = v + "/10: " + WORDS[Math.floor(v)];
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
    if (keyCode >= 48 && keyCode <= 57) { this.pick(keyCode === 48 ? 10 : keyCode - 48); return; } // 1-9, 0 is 10
    switch (k) {
      case "left": this.pick(this.value - 0.5); break;
      case "right": this.pick(this.value + 0.5); break;
      case "ok": this.save(); break;
      case "back": this.close(null); break;
    }
  };

  Home.RateSheet = RateSheet;
  Home.WORDS = WORDS;
})();
