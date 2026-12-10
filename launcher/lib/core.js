// Shared helpers: the luna bridge to webOS system services, and local storage.
(function () {
  "use strict";
  var Home = (window.Home = window.Home || {});

  // Live bridges stay referenced so they aren't garbage-collected mid-call.
  var pending = [];

  Home.onTV = typeof window.PalmServiceBridge !== "undefined";

  Home.luna = function (uri, params) {
    return new Promise(function (resolve, reject) {
      if (!Home.onTV) { reject({ preview: true }); return; }
      var bridge = new window.PalmServiceBridge();
      pending.push(bridge);
      bridge.onservicecallback = function (message) {
        pending.splice(pending.indexOf(bridge), 1);
        var result;
        try { result = JSON.parse(message); } catch (e) { result = { returnValue: false, errorText: String(message) }; }
        if (result.returnValue === false) reject(result); else resolve(result);
      };
      bridge.call(uri, JSON.stringify(params || {}));
    });
  };

  Home.launchApp = function (id, params) {
    var payload = { id: id };
    if (params) payload.params = params;
    return Home.luna("luna://com.webos.applicationManager/launch", payload);
  };

  // localStorage with JSON and an optional expiry. Storage can be full or off;
  // every caller treats a miss as "not cached".
  Home.store = {
    get: function (key) {
      try {
        var raw = JSON.parse(localStorage.getItem(key) || "null");
        if (!raw) return null;
        if (raw.exp && raw.exp < Date.now()) { localStorage.removeItem(key); return null; }
        return raw.v;
      } catch (e) { return null; }
    },
    set: function (key, value, ttlMs) {
      try {
        localStorage.setItem(key, JSON.stringify({ v: value, exp: ttlMs ? Date.now() + ttlMs : 0 }));
      } catch (e) { /* full or disabled: skip caching */ }
    },
  };

  Home.el = function (tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
})();
