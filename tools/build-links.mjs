#!/usr/bin/env node
/**
 * Writes the get-links and the app association files from tools/links.json. The site stays plain HTML: run this, then
 * commit what it wrote.
 *
 *   node tools/build-links.mjs                          # rebuild from tools/links.json
 *   node tools/build-links.mjs --studio <studio.json>   # first copy games[] and appStoreProviderToken from the
 *                                                       # bonbon-games repo's studio.json into tools/links.json
 *   node tools/build-links.mjs --check                  # exit 1 when a written file differs from what it would write
 *
 * Writes:
 *   get/get.js                              the redirect: iPhone to the App Store, Android to Google Play, the rest to
 *                                           the game on this site (README.md, "Get-links"); the home page loads it too
 *   get/<slug>/index.html                   one page per game; deeper paths (/get/<slug>/race) land on 404.html, which
 *                                           loads the same script
 *   .well-known/apple-app-site-association  universal links for every bundle id, paths /get/<slug> and /get/<slug>/*
 *   .well-known/assetlinks.json             Android App Links for every package that has a signing fingerprint in
 *                                           links.json (a package without one is left out: it could never verify)
 *   app-ads.txt                             the AdMob publisher line
 *   worker/get-links.js                     the same redirect as a server-side 302 (a Cloudflare Worker), for when the
 *                                           domain sits behind a host that runs code (README.md, "Server-side 302")
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const CONFIG = join(ROOT, "tools/links.json");
const args = process.argv.slice(2);
const check = args.includes("--check");
const studioAt = args.includes("--studio") ? args[args.indexOf("--studio") + 1] : "";

const cfg = JSON.parse(readFileSync(CONFIG, "utf8"));
if (studioAt) {
  const studio = JSON.parse(readFileSync(resolve(studioAt), "utf8"));
  cfg.appStoreProviderToken = String(studio.appStoreProviderToken ?? "").trim();
  cfg.games = (studio.games ?? []).map((g) => ({
    slug: g.slug, name: g.name, pitch: g.pitch ?? "", appStoreId: g.appStoreId ?? "", playPackage: g.playPackage ?? "",
    live: { ios: !!g.live?.ios, android: !!g.live?.android },
  }));
  for (const g of cfg.games) cfg.androidFingerprints[g.playPackage] ??= [];
  writeFileSync(CONFIG, JSON.stringify(cfg, null, 2) + "\n");
}
if (!cfg.games?.length) { console.error("tools/links.json has no games: run with --studio <path to bonbon-games/studio.json>"); process.exit(1); }
if (!/^[A-Z0-9]{10}$/.test(cfg.appleTeamId)) { console.error(`appleTeamId "${cfg.appleTeamId}" is not a 10-character Apple team id`); process.exit(1); }
if (!/^pub-\d{16}$/.test(cfg.admobPublisherId)) { console.error(`admobPublisherId "${cfg.admobPublisherId}" is not pub-<16 digits>`); process.exit(1); }

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const pt = /^\d+$/.test(cfg.appStoreProviderToken ?? "") ? cfg.appStoreProviderToken : "";
/** What the redirect needs per game: an App Store id only while live on the App Store, a package only while live on Play. */
const table = Object.fromEntries(cfg.games.map((g) => [g.slug, {
  name: g.name,
  ios: g.live.ios && /^\d+$/.test(g.appStoreId) ? g.appStoreId : "",
  android: g.live.android && g.playPackage ? g.playPackage : "",
}]));

const out = new Map();

/** The redirect itself, shared word for word by the page script (get/get.js) and the Worker (worker/get-links.js). */
const CORE = `  var GAMES = ${JSON.stringify(table)};
  var PT = ${JSON.stringify(pt)};
  function decode(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }
  function clean(v, max) { return String(v == null ? "" : v).replace(/[^A-Za-z0-9_.~-]/g, "").slice(0, max); }
  function cleanPath(v) { return String(v || "").split("/").map(function (s) { return clean(decode(s), 60); }).filter(Boolean).join("/").slice(0, 120); }
  function param(search, key) { var m = new RegExp("[?&]" + key + "=([^&#]*)").exec(search || ""); return m ? decode(m[1].replace(/\\+/g, " ")) : ""; }
  /** "ios" (iPhone, iPad, iPod; an iPad asking for the desktop site says Macintosh and has touch), "android" or "web". */
  function device(ua, touch) {
    if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) return "ios";
    if (/Android/i.test(ua)) return "android";
    return "web";
  }
  /** Where a get-link goes for one kind of device, or null when the path is not a known game's get-link. */
  function targetFor(kind, pathname, search) {
    var m = /^\\/get\\/([a-z0-9-]+)(?:\\/(.*))?$/.exec(pathname || "");
    if (!m || !Object.prototype.hasOwnProperty.call(GAMES, m[1])) return null;
    var slug = m[1], g = GAMES[slug];
    var path = cleanPath((m[2] || "").replace(/(^|\\/)index\\.html$/, ""));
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
  }`;

out.set("get/get.js", `// Get-links (README.md, "Get-links"): https://${cfg.domain}/get/<slug>/ sends an iPhone to the App Store, an Android phone
// to Google Play and anything else to the game on this site, keeping ?ct= (what was shared), ?code= and any deeper path.
// Written by tools/build-links.mjs from tools/links.json: do not edit by hand. Nothing is tracked or stored.
(function (root) {
  "use strict";
${CORE}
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
`);

out.set("worker/get-links.js", `// Get-links as a server-side 302 (README.md, "Server-side 302"): the same rules as get/get.js, answered before any page
// loads, for a Cloudflare Worker routed on ${cfg.domain}/get/* and ${cfg.domain}/.well-known/apple-app-site-association.
// Any other path goes on to GitHub Pages untouched.
// Written by tools/build-links.mjs from tools/links.json: do not edit by hand. Nothing is tracked or stored.
${CORE.replace(/^  /gm, "")}

export default {
  async fetch(request) {
    var url = new URL(request.url);
    if (url.pathname === "/.well-known/apple-app-site-association") {
      // GitHub Pages serves this extensionless file as application/octet-stream; Apple asks for application/json.
      var file = await fetch(request);
      var headers = new Headers(file.headers);
      headers.set("content-type", "application/json");
      return new Response(file.body, { status: file.status, headers: headers });
    }
    // A server sees no touch count, so an iPad asking for the desktop site gets a Mac's 302 to the home page, where
    // get.js (fromHome) sees its touch screen and sends it on to the App Store.
    var hit = target(request.headers.get("user-agent") || "", 0, url.pathname, url.search);
    if (!hit) return fetch(request);
    return new Response(null, { status: 302, headers: { location: new URL(hit.url, url).href, "cache-control": "private, no-store", vary: "User-Agent" } });
  },
};
`);

const header = `  <header class="site wrap">
    <a class="logo" href="/"><img src="/img/lollipop.svg" alt="" width="24" height="32">BonBon Studios</a>
    <nav class="site" aria-label="Main">
      <a href="/#games">Games</a>
      <a href="/#news">News</a>
      <a href="/#how">How we work</a>
      <a href="/support/">Support</a>
      <a href="/privacy/">Privacy</a>
    </nav>
  </header>`;

for (const g of cfg.games) {
  const t = table[g.slug];
  const buttons = [
    t.ios && `<a class="btn btn-red" data-store="ios" href="https://apps.apple.com/app/id${t.ios}?${pt ? `pt=${pt}&amp;` : ""}ct=link&amp;mt=8">Get it on the App Store</a>`,
    t.android && `<a class="btn btn-ink" data-store="android" href="https://play.google.com/store/apps/details?id=${esc(t.android)}">Get it on Google Play</a>`,
    `<a class="btn btn-ghost" data-store="web" href="/#${g.slug}">More about ${esc(g.name)}</a>`,
  ].filter(Boolean).map((b) => `      ${b}`).join("\n");
  const soon = !t.ios && !t.android ? `\n    <p>Coming soon to the App Store and Google Play.</p>` : "";
  out.set(`get/${g.slug}/index.html`, `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>Get ${esc(g.name)} · BonBon Studios</title>
  <meta name="description" content="${esc(g.pitch)}">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/style.css">
  <script src="/get/get.js"></script>
  <noscript><meta http-equiv="refresh" content="0; url=/#${g.slug}"></noscript>
</head>
<body>
${header}
  <main class="doc">
    <h1>${esc(g.name)}</h1>
    <p>${esc(g.pitch)}</p>${soon}
    <div class="cta-row">
${buttons}
    </div>
  </main>
</body>
</html>
`);
}

const ids = cfg.games.map((g) => g.playPackage).filter(Boolean);
// The iOS 13+ format (the games need iOS 15 or later). The bundle id is the same app id as the Android package.
out.set(".well-known/apple-app-site-association", JSON.stringify({
  applinks: {
    details: cfg.games.filter((g) => g.playPackage).map((g) => ({
      appIDs: [`${cfg.appleTeamId}.${g.playPackage}`],
      components: [{ "/": `/get/${g.slug}` }, { "/": `/get/${g.slug}/*` }],
    })),
  },
}, null, 2) + "\n");

// Only packages with a fingerprint: a statement without one can never verify, and some checkers call it malformed.
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;
for (const pkg of ids) {
  const bad = (cfg.androidFingerprints[pkg] ?? []).filter((f) => !FINGERPRINT.test(f));
  if (bad.length) { console.error(`androidFingerprints["${pkg}"]: ${bad.join(", ")} is not a SHA-256 written AA:BB:... (32 upper-case pairs)`); process.exit(1); }
}
const signed = ids.filter((pkg) => (cfg.androidFingerprints[pkg] ?? []).length);
out.set(".well-known/assetlinks.json", JSON.stringify(signed.map((pkg) => ({
  relation: ["delegate_permission/common.handle_all_urls"],
  target: { namespace: "android_app", package_name: pkg, sha256_cert_fingerprints: cfg.androidFingerprints[pkg] },
})), null, 2) + "\n");

// AdMob's line: the publisher id, DIRECT, Google's certification authority id (https://support.google.com/admob/answer/9363762).
out.set("app-ads.txt", `google.com, ${cfg.admobPublisherId}, DIRECT, f08c47fec0942fa0\n`);

let stale = 0;
for (const [rel, text] of out) {
  const at = join(ROOT, rel);
  const was = existsSync(at) ? readFileSync(at, "utf8") : null;
  if (was === text) continue;
  if (check) { console.error(`stale: ${rel}`); stale++; continue; }
  mkdirSync(dirname(at), { recursive: true });
  writeFileSync(at, text);
  console.log(`wrote ${rel}`);
}
const missing = ids.filter((pkg) => !signed.includes(pkg));
if (missing.length) console.log(`assetlinks.json leaves out ${missing.join(", ")}: no signing fingerprint yet (tools/links.json androidFingerprints)`);
if (check && stale) process.exit(1);
if (check) console.log("get-links and association files are up to date");
