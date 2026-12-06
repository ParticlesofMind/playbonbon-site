#!/usr/bin/env node
/**
 * Checks the get-links and the association files: `node tools/test-links.mjs`. No dependencies.
 * Prints where each game's get-link sends an iPhone, an Android phone and a desktop browser, then checks every rule
 * in README.md "Get-links". Exit 1 on the first failed check.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";

const ROOT = resolve(import.meta.dirname, "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const cfg = JSON.parse(read("tools/links.json"));
const sandbox = {};
vm.runInNewContext(read("get/get.js"), sandbox);
const { target } = sandbox.bonbonGet;

const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  ipad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  android: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  desktop: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};
const go = (ua, path, search = "", touch = 0) => target(UA[ua], touch, path, search);
const pt = cfg.appStoreProviderToken ? `pt=${cfg.appStoreProviderToken}&` : "";

for (const g of cfg.games) {
  const p = `/get/${g.slug}/`;
  const ios = go("iphone", p, "?ct=score");
  const android = go("android", p, "?ct=score");
  const desktop = go("desktop", p, "?ct=score");
  console.log(`${g.slug}\n  iPhone   ${ios.url}\n  Android  ${android.url}\n  desktop  ${desktop.url}`);
  // iPhone: the App Store with the campaign while live there, else the game on this site
  if (g.live.ios && g.appStoreId) assert.equal(ios.url, `https://apps.apple.com/app/id${g.appStoreId}?${pt}ct=score&mt=8`);
  else assert.equal(ios.url, `/#${g.slug}`);
  // Android: Google Play with a utm referrer while live there, else the game on this site
  if (g.live.android) assert.equal(android.url, `https://play.google.com/store/apps/details?id=${g.playPackage}&referrer=${encodeURIComponent("utm_source=bonbon&utm_medium=get_link&utm_campaign=score")}`);
  else assert.equal(android.url, `/#${g.slug}`);
  assert.equal(desktop.url, `/#${g.slug}`);
  // an iPad that asks for the desktop site still counts as iOS
  assert.equal(go("ipad", p, "?ct=score", 5).to, ios.to);
  assert.equal(go("ipad", p, "?ct=score", 0).to, "web");
}

// ?code= and a deeper path ride along; ct defaults to "link"; odd characters are dropped
const live = cfg.games.find((g) => g.live.ios && g.appStoreId);
if (live) {
  assert.equal(go("iphone", `/get/${live.slug}`).url, `https://apps.apple.com/app/id${live.appStoreId}?${pt}ct=link&mt=8`);
  assert.equal(go("iphone", `/get/${live.slug}/index.html`, "?ct=invite").url, `https://apps.apple.com/app/id${live.appStoreId}?${pt}ct=invite&mt=8`);
  assert.equal(go("iphone", `/get/${live.slug}/race`, "?ct=<script>&code=K7QM2X").url, `https://apps.apple.com/app/id${live.appStoreId}?${pt}ct=script&mt=8`);
}
assert.equal(go("desktop", "/get/scrub-rush/race/2", "?code=K7QM2X&ct=ghost").url, "/?code=K7QM2X&path=race%2F2#scrub-rush");
const playOn = sandbox.bonbonGet.targetFor;
// a package live on Play gets the path and the code in the referrer (checked against a pretend live entry)
const fake = { ...sandbox.bonbonGet.games["scrub-rush"], android: "com.particlesofmind.scrubrush" };
sandbox.bonbonGet.games["scrub-rush"] = fake;
assert.equal(playOn("android", "/get/scrub-rush/race", "?ct=ghost&code=K7QM2X").url,
  `https://play.google.com/store/apps/details?id=com.particlesofmind.scrubrush&referrer=${encodeURIComponent("utm_source=bonbon&utm_medium=get_link&utm_campaign=ghost&utm_content=race&code=K7QM2X")}`);
// not a get-link: nothing happens (the 404 page stays)
assert.equal(go("iphone", "/get/not-a-game/"), null);
assert.equal(go("iphone", "/privacy/"), null);

// apple-app-site-association: every bundle id with the team id, paths /get/<slug> and /get/<slug>/*
const aasa = JSON.parse(read(".well-known/apple-app-site-association"));
const details = aasa.applinks.details;
assert.equal(details.length, cfg.games.length);
for (const g of cfg.games) {
  const d = details.find((x) => x.appIDs.includes(`${cfg.appleTeamId}.${g.playPackage}`));
  assert.ok(d, `AASA lists ${g.playPackage}`);
  assert.deepEqual(d.components, [{ "/": `/get/${g.slug}` }, { "/": `/get/${g.slug}/*` }]);
}
// assetlinks.json: every package, handle_all_urls, fingerprints as in links.json
const links = JSON.parse(read(".well-known/assetlinks.json"));
assert.equal(links.length, cfg.games.length);
for (const g of cfg.games) {
  const s = links.find((x) => x.target.package_name === g.playPackage);
  assert.ok(s, `assetlinks lists ${g.playPackage}`);
  assert.deepEqual(s.relation, ["delegate_permission/common.handle_all_urls"]);
  assert.equal(s.target.namespace, "android_app");
  for (const f of s.target.sha256_cert_fingerprints) assert.match(f, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/, `${g.playPackage} fingerprint ${f}`);
}
// app-ads.txt: the AdMob line
assert.equal(read("app-ads.txt").trim(), `google.com, ${cfg.admobPublisherId}, DIRECT, f08c47fec0942fa0`);
// every get page loads the script, and nothing on the site is set under 13px
for (const g of cfg.games) assert.match(read(`get/${g.slug}/index.html`), /<script src="\/get\/get\.js"><\/script>/);
assert.match(read("404.html"), /<script src="\/get\/get\.js"><\/script>/);
for (const m of read("style.css").matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) assert.ok(Number(m[1]) >= 13, `style.css font-size ${m[1]}px`);

console.log(`\nok: ${cfg.games.length} games, AASA ${details.length} apps, assetlinks ${links.length} packages, app-ads.txt`);
