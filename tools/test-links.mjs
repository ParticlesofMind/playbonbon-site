#!/usr/bin/env node
/**
 * Checks the get-links and the association files: `node tools/test-links.mjs`. No dependencies.
 * Prints where each game's get-link sends an iPhone, an Android phone and a desktop browser, then checks every rule
 * in README.md "Get-links", for the page script (get/get.js) and the Worker (worker/get-links.js) alike, with today's
 * live flags and with every game live on both stores. Exit 1 on the first failed check.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";

const ROOT = resolve(import.meta.dirname, "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const cfg = JSON.parse(read("tools/links.json"));

const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  ipad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  android: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  desktop: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

/** The generated sources, optionally with another games table and provider token in place of the baked ones. */
function source(rel, games, pt) {
  let src = read(rel);
  if (games) src = src.replace(/^(\s*)var GAMES = .*;$/m, (_, sp) => `${sp}var GAMES = ${JSON.stringify(games)};`);
  if (pt !== undefined) src = src.replace(/^(\s*)var PT = .*;$/m, (_, sp) => `${sp}var PT = ${JSON.stringify(pt)};`);
  return src;
}
function pageScript(games, pt) {
  const sandbox = {};
  vm.runInNewContext(source("get/get.js", games, pt), sandbox);
  return sandbox.bonbonGet;
}
async function worker(games, pt) {
  const mod = await import(`data:text/javascript,${encodeURIComponent(source("worker/get-links.js", games, pt))}`);
  return mod.default;
}
/** What the Worker answers for one request: { status, location } (origin requests are recorded, not sent). */
async function ask(w, who, path) {
  const origin = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (req) => { origin.push(new URL(req.url).pathname); return new Response("{}", { status: 200, headers: { "content-type": "application/octet-stream" } }); };
  try {
    const res = await w.fetch(new Request(`https://${cfg.domain}${path}`, { headers: { "user-agent": UA[who] } }));
    return { status: res.status, location: res.headers.get("location"), type: res.headers.get("content-type"), origin };
  } finally { globalThis.fetch = realFetch; }
}

// What each device should get, from links.json's rules (README.md, "Get-links").
const pt = /^\d+$/.test(cfg.appStoreProviderToken ?? "") ? cfg.appStoreProviderToken : "";
function expected(g, kind, { ct = "link", path = "", code = "" } = {}, live = g.live, token = pt) {
  if (kind === "ios" && live.ios && g.appStoreId) return `https://apps.apple.com/app/id${g.appStoreId}?${token ? `pt=${token}&` : ""}ct=${ct}&mt=8`;
  if (kind === "android" && live.android && g.playPackage) {
    const ref = `utm_source=bonbon&utm_medium=get_link&utm_campaign=${ct}${path ? `&utm_content=${path}` : ""}${code ? `&code=${code}` : ""}`;
    return `https://play.google.com/store/apps/details?id=${g.playPackage}&referrer=${encodeURIComponent(ref)}`;
  }
  const q = [`ct=${ct}`, code && `code=${code}`, path && `path=${encodeURIComponent(path)}`].filter(Boolean);
  return `/?${q.join("&")}#${g.slug}`;
}
const CASES = [
  { suffix: "/", search: "?ct=score", want: { ct: "score" } },
  { suffix: "", search: "", want: {} },
  { suffix: "/index.html", search: "?ct=invite", want: { ct: "invite" } },
  { suffix: "/race", search: "?ct=ghost&code=K7QM2X", want: { ct: "ghost", path: "race", code: "K7QM2X" } },
  { suffix: "/race/2/", search: "?code=K7QM2X&ct=<script>", want: { ct: "script", path: "race/2", code: "K7QM2X" } },
];
const KIND = { iphone: "ios", android: "android", desktop: "web" };

async function checkAll(label, games, live, token) {
  const page = pageScript(games && Object.fromEntries(Object.entries(games)), token);
  const w = await worker(games, token);
  let n = 0;
  for (const g of cfg.games) {
    for (const c of CASES) {
      const path = `/get/${g.slug}${c.suffix}`;
      for (const who of ["iphone", "android", "desktop"]) {
        const want = expected(g, KIND[who], c.want, live(g), token);
        assert.equal(page.target(UA[who], who === "desktop" ? 0 : 5, path, c.search).url, want, `${label} get.js ${who} ${path}${c.search}`);
        const res = await ask(w, who, path + c.search);
        assert.equal(res.status, 302, `${label} worker ${who} ${path}${c.search}`);
        assert.equal(res.location, new URL(want, `https://${cfg.domain}${path}`).href, `${label} worker ${who} ${path}${c.search}`);
        n++;
      }
    }
    // an iPad that asks for the desktop site still counts as iOS in the page script (it has touch)
    assert.equal(page.target(UA.ipad, 5, `/get/${g.slug}/`, "").to, live(g).ios && g.appStoreId ? "ios" : "web");
    assert.equal(page.target(UA.ipad, 0, `/get/${g.slug}/`, "").to, "web");
    // The Worker cannot see touch, so that iPad gets a Mac's 302 to the home page; get.js there (fromHome) sends it on
    // to the App Store, and leaves a Mac, a game not on the App Store and a plain visit to the home page alone.
    for (const c of CASES) {
      const res = await ask(w, "ipad", `/get/${g.slug}${c.suffix}${c.search}`);
      const home = new URL(res.location);
      assert.equal(res.status, 302, `${label} worker ipad ${g.slug}${c.suffix}`);
      assert.equal(home.pathname + home.search + home.hash, expected(g, "web", c.want, live(g), token), `${label} worker ipad ${g.slug}${c.suffix}`);
      const onHome = (ua, touch) => page.fromHome(ua, touch, home.pathname, home.search, home.hash);
      const ios = live(g).ios && g.appStoreId;
      assert.equal(onHome(UA.ipad, 5)?.url ?? null, ios ? expected(g, "ios", c.want, live(g), token) : null, `${label} home ipad ${g.slug}${c.suffix}`);
      assert.equal(onHome(UA.iphone, 5)?.url ?? null, ios ? expected(g, "ios", c.want, live(g), token) : null, `${label} home iphone ${g.slug}${c.suffix}`);
      const play = live(g).android && g.playPackage;
      assert.equal(onHome(UA.android, 5)?.url ?? null, play ? expected(g, "android", c.want, live(g), token) : null, `${label} home android ${g.slug}${c.suffix}`);
      assert.equal(onHome(UA.ipad, 0), null, `${label} home mac ${g.slug}${c.suffix}`);
      assert.equal(onHome(UA.desktop, 0), null, `${label} home desktop ${g.slug}${c.suffix}`);
      n++;
    }
    assert.equal(page.fromHome(UA.ipad, 5, "/", "", `#${g.slug}`), null, "a plain visit to the home page stays");
    assert.equal(page.fromHome(UA.ipad, 5, "/privacy/", "?ct=score", `#${g.slug}`), null, "only the home page");
  }
  return n;
}

// 1. Today's links.json: print where every game goes, then check every case on both implementations.
const today = pageScript();
for (const g of cfg.games) {
  const at = (who) => today.target(UA[who], 0, `/get/${g.slug}/`, "?ct=score").url;
  console.log(`${g.slug}\n  iPhone   ${at("iphone")}\n  Android  ${at("android")}\n  desktop  ${at("desktop")}`);
}
const nToday = await checkAll("today", undefined, (g) => g.live);

// 2. Every game live on both stores with a provider token: the App Store with pt, Play with the utm referrer.
const allLive = Object.fromEntries(cfg.games.map((g) => [g.slug, { name: g.name, ios: g.appStoreId, android: g.playPackage }]));
const nLive = await checkAll("all live", allLive, (g) => ({ ios: !!g.appStoreId, android: !!g.playPackage }), "123456");

// 3. Not a get-link: nothing happens in the page, and the Worker hands it to GitHub Pages untouched.
for (const p of ["/get/not-a-game/", "/privacy/"]) assert.equal(today.target(UA.iphone, 0, p, ""), null);
const w = await worker();
const passed = await ask(w, "iphone", "/get/not-a-game/");
assert.deepEqual([passed.status, passed.location, passed.origin], [200, null, ["/get/not-a-game/"]]);
// The Worker re-serves the AASA as application/json (GitHub Pages says application/octet-stream).
const aasaRes = await ask(w, "desktop", "/.well-known/apple-app-site-association");
assert.deepEqual([aasaRes.status, aasaRes.type, aasaRes.origin], [200, "application/json", ["/.well-known/apple-app-site-association"]]);
// The page script and the Worker share one core, generated once.
const core = (src, end) => src.slice(src.lastIndexOf("\n", src.indexOf("var GAMES")) + 1, src.indexOf(end)).trimEnd();
assert.equal(core(read("get/get.js"), "root.bonbonGet").replace(/^ {2}/gm, ""), core(read("worker/get-links.js"), "export default"));

// apple-app-site-association: every bundle id with the team id, paths /get/<slug> and /get/<slug>/*
const aasa = JSON.parse(read(".well-known/apple-app-site-association"));
const details = aasa.applinks.details;
assert.equal(details.length, cfg.games.length);
for (const g of cfg.games) {
  const d = details.find((x) => x.appIDs.includes(`${cfg.appleTeamId}.${g.playPackage}`));
  assert.ok(d, `AASA lists ${g.playPackage}`);
  assert.deepEqual(d.components, [{ "/": `/get/${g.slug}` }, { "/": `/get/${g.slug}/*` }]);
}
// assetlinks.json: exactly the packages with a fingerprint in links.json, handle_all_urls, well-formed SHA-256s
const links = JSON.parse(read(".well-known/assetlinks.json"));
const signed = cfg.games.map((g) => g.playPackage).filter((pkg) => (cfg.androidFingerprints[pkg] ?? []).length);
assert.deepEqual(links.map((s) => s.target.package_name), signed);
for (const s of links) {
  assert.deepEqual(s.relation, ["delegate_permission/common.handle_all_urls"]);
  assert.equal(s.target.namespace, "android_app");
  assert.ok(s.target.sha256_cert_fingerprints.length > 0);
  for (const f of s.target.sha256_cert_fingerprints) assert.match(f, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/, `${s.target.package_name} fingerprint ${f}`);
}
// the placeholder list names every package
for (const g of cfg.games) assert.ok(Array.isArray(cfg.androidFingerprints[g.playPackage]), `androidFingerprints lists ${g.playPackage}`);
// app-ads.txt: the AdMob line
assert.equal(read("app-ads.txt").trim(), `google.com, ${cfg.admobPublisherId}, DIRECT, f08c47fec0942fa0`);
// every get page loads the script, and nothing on the site is set under 13px
for (const g of cfg.games) assert.match(read(`get/${g.slug}/index.html`), /<script src="\/get\/get\.js"><\/script>/);
assert.match(read("404.html"), /<script src="\/get\/get\.js"><\/script>/);
assert.match(read("index.html"), /<script src="\/get\/get\.js"><\/script>/);
for (const m of read("style.css").matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) assert.ok(Number(m[1]) >= 13, `style.css font-size ${m[1]}px`);

console.log(`\nok: ${cfg.games.length} games, ${nToday} + ${nLive} get-link cases on get.js and the Worker (302 each; iPad desktop mode included), AASA ${details.length} apps, assetlinks ${links.length} of ${cfg.games.length} packages (the rest have no fingerprint yet), app-ads.txt`);
