// Get-links as a server-side 302 (README.md, "Server-side 302"): the same rules as get/get.js, answered before any page
// loads, for a Cloudflare Worker routed on playbonbon.com/get/* and playbonbon.com/.well-known/apple-app-site-association.
// Any other path goes on to GitHub Pages untouched.
// Written by tools/build-links.mjs from tools/links.json: do not edit by hand. Nothing is tracked or stored.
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
