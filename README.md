# playbonbon.com

The public BonBon Studios website: home (games, news, how we work), privacy policy (`/privacy/`) and support (`/support/`). Plain static HTML served by GitHub Pages from `main`; `CNAME` sets the custom domain.

Every store listing links to `https://playbonbon.com/privacy/` and `https://playbonbon.com/support/`. When a game adds a new kind of data (a new SDK, analytics fields, a new server table), update the privacy policy in the same change (a row in its "What we collect" table plus a section) and bump its effective date. Nothing private goes in this repo.

- `img/games/`: real screenshots. Scrub Rush and Run Luke, Run! come from their App Store screenshots (`games/<slug>/store/ios/screenshots` on each game branch); Gutspin, Stomp Street and Fear Frame are frames captured from their builds through `window.__game.moments`. WebP, about 1200 px wide (landscape) or 600 px (portrait).
- `img/lollipop.svg`, `favicon.svg`: the studio lollipop (the spiral Ben picked on Nov 15), drawn from `games/run-luke-run/src/studio-intro/marks.ts`.
- `fonts/`: Nunito, self-hosted (SIL Open Font License), so the site loads nothing from third parties and the privacy policy's "no cookies, analytics or trackers" stays true.
- News lives in `index.html` (`#news`), newest first.
- `get/`, `.well-known/`, `app-ads.txt`: the get-links and the app association files, below.

## Get-links

`https://playbonbon.com/get/<slug>/` is the link a BonBon game puts in every share (kit.share, `docs/share.md` in the bonbon-games repo). `get/get.js` sends:

| Who opens it | Where it goes |
| --- | --- |
| iPhone or iPad, game live on the App Store | `https://apps.apple.com/app/id<appStoreId>?pt=<provider token>&ct=<ct>&mt=8` (`pt` left out while studio.json's `appStoreProviderToken` is empty). An iPad asking for the desktop site says Macintosh; `get.js` tells it by its touch screen, on the get page or, behind the Worker, on the home page it was sent to |
| Android phone, game live on Google Play | `https://play.google.com/store/apps/details?id=<package>&referrer=` + the URL-encoded `utm_source=bonbon&utm_medium=get_link&utm_campaign=<ct>&utm_content=<path>&code=<code>` |
| anything else, or a store the game is not live on yet | the game on the home page: `/?ct=<ct>&code=<code>&path=<path>#<slug>`; with a code, the game's card shows it and the link to open on a phone with the game (`site.js`) |

`ct` is what was shared (`?ct=score`, `?ct=invite`; `link` when the link has none), at most 40 letters, digits, `_ . ~ -`. The site tracks and stores nothing; the stores count installs per `ct`: Play Console by UTM campaign once the game is live on Play, App Store Connect (App Analytics, Sources, Campaigns) only for links that also carry the provider token `pt`, so not before studio.json's `appStoreProviderToken` is filled in and the pages are rebuilt. `?code=` and a deeper path (`/get/scrub-rush/race?code=K7QM2X`) ride along to Play and the home page; the App Store takes campaign fields only. A deeper path has no page of its own: GitHub Pages serves `404.html`, which loads the same script.

With the game installed the phone never loads the page: iOS opens the app on the link (universal links, `.well-known/apple-app-site-association`) and Android does once the link verifies (App Links, `.well-known/assetlinks.json`); the game's `kit.links` routes it (`docs/links.md` in bonbon-games).

GitHub Pages serves files only, so on Pages alone the jump happens in the browser (`location.replace` in the page's head; without JavaScript a `<noscript>` refresh to the home page): `curl -I` sees `200`, a phone lands in the store. For the same rules as a server-side `302`, see "Server-side 302" below.

### Files

`node tools/build-links.mjs` writes these from `tools/links.json`; never edit them by hand:

| File | What |
| --- | --- |
| `get/get.js` | the redirect, with each game's App Store id (only while live there) and Play package (only while live there) |
| `get/<slug>/index.html` | one page per game: name, pitch, store buttons carrying the same links |
| `.well-known/apple-app-site-association` | `<team id>.<bundle id>` for every game, paths `/get/<slug>` and `/get/<slug>/*` |
| `.well-known/assetlinks.json` | every Android package that has a signing fingerprint, with `handle_all_urls` (`[]` while none has one) |
| `app-ads.txt` | `google.com, <AdMob publisher id>, DIRECT, f08c47fec0942fa0` |
| `worker/get-links.js` | the redirect of `get/get.js` as a Cloudflare Worker (below); the two share one generated core |

`tools/links.json` holds the site's own ids (Apple team id, AdMob publisher id, Android fingerprints) and a copy of studio.json's `games[]` and `appStoreProviderToken`. When studio.json changes (a new game, an App Store id, a live flag, the provider token):

```
node tools/build-links.mjs --studio ../bonbon-games/studio.json
node tools/test-links.mjs
```

then commit what changed. `node tools/build-links.mjs --check` fails when a written file is out of date.

**Android fingerprints.** `androidFingerprints` is the placeholder list: every package, with an empty array until its first Play upload. Then copy the SHA-256 of the app signing key certificate (Play Console, the app, Test and release, App integrity, App signing) into its array as `AA:BB:...`, rebuild and commit; add the upload key's too if builds installed outside Play should verify. `assetlinks.json` lists a package only once it has one, since a statement without a fingerprint never verifies. Until then Android opens that game's get-links in the browser, where `get/get.js` sends the player to Play while the game is live there and to the game on the home page before that.

**HTTPS.** Universal links and App Links verify only over HTTPS, with no redirect on the two `.well-known` files. Until playbonbon.com serves HTTPS the get-links work in the browser, and the apps open from them once it does. Then check what the phones read: `curl -s https://app-site-association.cdn-apple.com/a/v1/playbonbon.com` (Apple's copy of the AASA) and `https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://playbonbon.com&relation=delegate_permission/common.handle_all_urls`. GitHub Pages serves the extensionless `apple-app-site-association` as `application/octet-stream`; if Apple's copy stays empty because of it, the Worker below serves it as `application/json`.

### Server-side 302

For a real `302` (link previewers and anything else that runs no JavaScript go straight to the store), put the generated Worker in front of the two paths it handles. It needs the domain on Cloudflare (its nameservers moved there, proxied, SSL/TLS mode Full, GitHub Pages stays the origin):

```
cd worker && npx wrangler deploy
```

`worker/wrangler.toml` routes `playbonbon.com/get/*` and `playbonbon.com/.well-known/apple-app-site-association` to it; every other path never reaches it. It answers each get-link with `302` and the same target as `get/get.js` (`Cache-Control: private, no-store`, `Vary: User-Agent`), passes any other `/get/` path on to Pages, and re-serves the AASA as `application/json`. `node tools/test-links.mjs` checks it against the same cases as the page script.
