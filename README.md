# playbonbon.com

The public BonBon Studios website: home (games, news, how we work), privacy policy (`/privacy/`) and support (`/support/`). Plain static HTML served by GitHub Pages from `main`; `CNAME` sets the custom domain.

Every store listing links to `https://playbonbon.com/privacy/` and `https://playbonbon.com/support/`. When a game adds a new kind of data (a new SDK, accounts, analytics fields), update the privacy policy in the same change and bump its effective date. Nothing private goes in this repo.

- `img/games/`: real screenshots. Scrub Rush and Run Luke, Run! come from their App Store screenshots (`games/<slug>/store/ios/screenshots` on each game branch); Gutspin, Stomp Street and Fear Frame are frames captured from their builds through `window.__game.moments`. WebP, about 1200 px wide (landscape) or 600 px (portrait).
- `img/lollipop.svg`, `favicon.svg`: the studio lollipop (the spiral Ben picked on Nov 15), drawn from `games/run-luke-run/src/studio-intro/marks.ts`.
- `fonts/`: Nunito, self-hosted (SIL Open Font License), so the site loads nothing from third parties and the privacy policy's "no cookies, analytics or trackers" stays true.
- News lives in `index.html` (`#news`), newest first.
- `get/`, `.well-known/`, `app-ads.txt`: the get-links and the app association files, below.

## Get-links

`https://playbonbon.com/get/<slug>/` is the link a BonBon game puts in every share (kit.share, `docs/share.md` in the bonbon-games repo). `get/get.js` sends:

| Who opens it | Where it goes |
| --- | --- |
| iPhone or iPad, game live on the App Store | `https://apps.apple.com/app/id<appStoreId>?pt=<provider token>&ct=<ct>&mt=8` (`pt` left out while studio.json's `appStoreProviderToken` is empty) |
| Android phone, game live on Google Play | `https://play.google.com/store/apps/details?id=<package>&referrer=` + the URL-encoded `utm_source=bonbon&utm_medium=get_link&utm_campaign=<ct>&utm_content=<path>&code=<code>` |
| anything else, or a store the game is not live on yet | the game on the home page: `/?code=<code>&path=<path>#<slug>` |

`ct` is what was shared (`?ct=score`, `?ct=invite`; `link` when the link has none), at most 40 letters, digits, `_ . ~ -`. App Store Connect (App Analytics, Sources, Campaigns) and Play Console (acquisition by UTM campaign) count installs per `ct` from the link itself: the site tracks and stores nothing. `?code=` and a deeper path (`/get/scrub-rush/race?code=K7QM2X`) ride along to Play and the home page; the App Store takes campaign fields only. A deeper path has no page of its own: GitHub Pages serves `404.html`, which loads the same script.

With the game installed the phone never loads the page: iOS opens the app on the link (universal links, `.well-known/apple-app-site-association`) and Android does once the link verifies (App Links, `.well-known/assetlinks.json`); the game's `kit.links` routes it (`docs/links.md` in bonbon-games).

GitHub Pages serves files only, so the jump happens in the browser (`location.replace` in the page's head; without JavaScript a `<noscript>` refresh to the home page): `curl -I` sees `200`, a phone lands in the store. A server-side `302` needs a host that runs code per request.

### Files

`node tools/build-links.mjs` writes these from `tools/links.json`; never edit them by hand:

| File | What |
| --- | --- |
| `get/get.js` | the redirect, with each game's App Store id (only while live there) and Play package (only while live there) |
| `get/<slug>/index.html` | one page per game: name, pitch, store buttons carrying the same links |
| `.well-known/apple-app-site-association` | `<team id>.<bundle id>` for every game, paths `/get/<slug>` and `/get/<slug>/*` |
| `.well-known/assetlinks.json` | every Android package with `handle_all_urls` and its signing fingerprints |
| `app-ads.txt` | `google.com, <AdMob publisher id>, DIRECT, f08c47fec0942fa0` |

`tools/links.json` holds the site's own ids (Apple team id, AdMob publisher id, Android fingerprints) and a copy of studio.json's `games[]` and `appStoreProviderToken`. When studio.json changes (a new game, an App Store id, a live flag, the provider token):

```
node tools/build-links.mjs --studio ../bonbon-games/studio.json
node tools/test-links.mjs
```

then commit what changed. `node tools/build-links.mjs --check` fails when a written file is out of date.

**Android fingerprints.** `androidFingerprints` lists every package with an empty array until its first Play upload. Then copy the SHA-256 of the app signing key certificate (Play Console, the app, Test and release, App integrity, App signing) into its array as `AA:BB:...`, rebuild and commit; add the upload key's too if internal-track builds should verify. Until then Android opens get-links in the browser, which sends the player to Play.

**HTTPS.** Universal links and App Links verify only over HTTPS, with no redirect on the two `.well-known` files. Until playbonbon.com serves HTTPS the get-links work in the browser, and the apps open from them once it does.
