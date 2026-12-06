// Get-links (README.md, "Get-links"): https://playbonbon.com/get/<slug>/ sends an iPhone to the App Store, an Android phone
// to Google Play and anything else to the game on this site, keeping ?ct= (what was shared), ?code= and any deeper path.
// Written by tools/build-links.mjs from tools/links.json: do not edit by hand. Nothing is tracked or stored.
(function (root) {
  "use strict";
  var GAMES = {"run-luke-run":{"name":"Run Luke, Run!","ios":"6829335143","android":""},"scrub-rush":{"name":"Scrub Rush","ios":"6829341216","android":""},"fear-frame":{"name":"Fear Frame","ios":"","android":""},"stomp-street":{"name":"Stomp Street","ios":"","android":""},"gutspin":{"name":"Gutspin","ios":"","android":""},"gnomes-and-giants":{"name":"Gnomes and Giants","ios":"","android":""},"midway-through-hell":{"name":"Midway Through Hell","ios":"","android":""}};
  var PT = "";
  function decode(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }
  function clean(v, max) { return String(v == null ? "" : v).replace(/[^A-Za-z0-9_.~-]/g, "").slice(0, max); }
  function cleanPath(v) { return String(v || "").split("/").map(function (s) { return clean(decode(s), 60); }).filter(Boolean).join("/").slice(0, 120); }
  function param(search, key) { var m = new RegExp("[?&]" + key + "=([^&#]*)").exec(search || ""); return m ? decode(m[1].replace(/\+/g, " ")) : ""; }
  /** "ios" (iPhone, iPad, iPod; an iPad asking for the desktop site says Macintosh and has touch), "android" or "web". */
  function device(ua, touch) {
    if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) return "ios";
    if (/Android/i.test(ua)) return "android";
    return "web";
  }
  /** Where a get-link goes for one kind of device, or null when the path is not a known game's get-link. */
  function targetFor(kind, pathname, search) {
    var m = /^\/get\/([a-z0-9-]+)(?:\/(.*))?$/.exec(pathname || "");
    if (!m || !Object.prototype.hasOwnProperty.call(GAMES, m[1])) return null;
    var slug = m[1], g = GAMES[slug];
    var path = cleanPath((m[2] || "").replace(/(^|\/)index\.html$/, ""));
    var ct = clean(param(search, "ct"), 40) || "link";
    var code = clean(param(search, "code"), 64);
    if (kind === "ios" && g.ios) {
      return { to: "ios", url: "https://apps.apple.com/app/id" + g.ios + "?" + (PT ? "pt=" + PT + "&" : "") + "ct=" + ct + "&mt=8" };
    }
    if (kind === "android" && g.android) {
      var ref = "utm_source=bonbon&utm_medium=get_link&utm_campaign=" + ct + (path ? "&utm_content=" + path : "") + (code ? "&code=" + code : "");
      return { to: "android", url: "https://play.google.com/store/apps/details?id=" + g.android + "&referrer=" + encodeURIComponent(ref) };
    }
    // ct also marks the visit as a get-link's on the home page, for an iPad the Worker took for a Mac (fromHome).
    var q = ["ct=" + ct];
    if (code) q.push("code=" + code);
    if (path) q.push("path=" + encodeURIComponent(path));
    return { to: "web", url: "/?" + q.join("&") + "#" + slug };
  }
  function target(ua, touch, pathname, search) { return targetFor(device(ua, touch), pathname, search); }
  /** On the home page, a get-link that was sent there (/?ct=..#<slug>) opened on a phone or tablet: its store, else null. */
  function fromHome(ua, touch, pathname, search, hash) {
    var slug = String(hash || "").replace(/^#/, ""), ct = param(search, "ct");
    if (pathname !== "/" || !ct || !Object.prototype.hasOwnProperty.call(GAMES, slug)) return null;
    var kind = device(ua, touch);
    var hit = kind === "web" ? null : targetFor(kind, "/get/" + slug + "/" + param(search, "path"), search);
    return hit && hit.to !== "web" ? hit : null;
  }
  root.bonbonGet = { target: target, targetFor: targetFor, fromHome: fromHome, games: GAMES };
  if (typeof location === "undefined" || typeof navigator === "undefined") return;
  var ua = navigator.userAgent || "", touch = navigator.maxTouchPoints || 0;
  var home = fromHome(ua, touch, location.pathname, location.search, location.hash);
  if (home) { location.replace(home.url); return; }
  var hit = target(ua, touch, location.pathname, location.search);
  if (!hit) return;
  location.replace(hit.url);
  // If the browser stays (an in-app browser that blocks the jump), the buttons carry the same links.
  document.addEventListener("DOMContentLoaded", function () {
    var links = document.querySelectorAll("a[data-store]");
    for (var i = 0; i < links.length; i++) {
      var t = targetFor(links[i].getAttribute("data-store"), location.pathname, location.search);
      if (t) links[i].href = t.url;
    }
  });
})(this);
