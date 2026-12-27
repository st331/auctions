# BoE Auction Scanner

A static website, hosted on GitHub Pages, that scans **every auction house in a World of Warcraft region** for the
**current season's Bind-on-Equip raid gear** and lets you find the cheapest listing that matches exactly what you
want: item, item level / difficulty, socket, secondary stats (with *any / all / exactly* matching and a "major stat"
option), tertiary stat, maximum buyout and realm. Every listing also shows what it costs in real money, both at your
own gold price and via the WoW Token.

Everything runs on GitHub: a GitHub Actions workflow scans the auction houses about every 10 minutes and deploys the
site plus fresh data to GitHub Pages. There is no server to maintain.

## How it works

```
GitHub Actions (every ~10 min)                        GitHub Pages (static)
┌──────────────────────────────────────┐              ┌──────────────────────────────────┐
│ 1. build the site (Vite + React)     │   deploy     │ index.html + JS/CSS              │
│ 2. scanner: Blizzard API ──────────┐ │ ───────────▶ │ data/index.json                  │
│    • every connected realm         │ │              │ data/<region>.json  (listings)   │
│    • keep season BoEs w/ buyout    │ │              │ data/bonuses.json   (bonus ids)  │
│    • skip realms unchanged (304)   │ │              │ history/<month>.ndjson (prices)  │
│ 3. once a day: commit a price      │ │              └──────────────────────────────────┘
│    summary to history/             │ │                        │
│ 4. upload dist/ as Pages artifact  ◀─┘                        ▼
└──────────────────────────────────────┘             Browser: filters, sorting and the real-money
                                                     cost columns run locally; the page reloads
                                                     newer scans on its own.
```

* `src/shared/` – season configuration, bonus-id decoding (item level, upgrade track, socket, tertiary, secondaries) and the filter logic. Used by both the scanner and the site.
* `src/scanner/` – Node script run by the workflow. Fetches the connected-realm list, downloads each realm's auction dump in parallel, keeps only the season's BoEs that have a buyout, and writes compact JSON.
* `src/web/` – the React site.
* `history/` – one small file per month holding a daily price summary per region, item and difficulty. The workflow
  commits to it once a day (see *Price history*).
* `.github/workflows/scan-and-deploy.yml` – the scan + deploy workflow.

## Setup (one time)

1. **Create a Blizzard API client** at <https://develop.battle.net/access/clients> (any name; no redirect URL is
   needed). Note the *Client ID* and *Client Secret*.
2. **Add repository secrets** (Settings → Secrets and variables → Actions → *Secrets*):
   * `BLIZZARD_CLIENT_ID`
   * `BLIZZARD_CLIENT_SECRET`
3. *(Optional)* **Repository variables** (same page, *Variables* tab):
   * `REGIONS` – comma separated regions to scan, default `us,eu` (supported: `us`, `eu`, `kr`, `tw`). Each extra region adds a few minutes per run.
   * `SCAN_CONCURRENCY` – parallel realm downloads, default `6`.
   * `SCAN_INTERVAL_SECONDS` – time between scans, default `600`.
4. **Enable GitHub Pages with the "GitHub Actions" source**: Settings → Pages → *Build and deployment* → Source:
   **GitHub Actions**. (The workflow also tries to enable this automatically on its first run.)
5. **Get this code onto the repository's default branch** (scheduled workflows only run there, and pushes deploy only
   from there) and run the workflow once by hand: Actions → *Scan auctions and deploy* → *Run workflow*. After it
   finishes the site is at `https://<your-user>.github.io/<repo>/`.

From then on a scan runs about every **10 minutes**. Notes:

* GitHub throttles `schedule` triggers heavily (the cron line often fires hours apart), so each run queues the next
  one: a separate `queue-next` job dispatches the next run with a delay so that scans start every
  `SCAN_INTERVAL_SECONDS` (repository variable, default 600, minimum 300). That job runs even when the scan or the
  deploy failed, so one bad run cannot stop the sequence, and the Pages deploy itself is retried up to three times.
  The delay is spent in a separate `wait` job, so a push that deploys new code never waits behind it. A code push
  cancels every pending scan run, deploys, and starts a fresh sequence, so the site never falls back to older code.
  The cron line is only a backstop. To pause scanning, disable the workflow on the Actions page.
* The site checks for a newer scan every minute (and whenever its tab becomes visible again) and reloads the listings
  automatically, keeping your filters. The header shows both the scan time and Blizzard's snapshot time.
* Blizzard refreshes each realm's auction-house snapshot roughly **once per hour**, so scanning more often than that
  mostly re-uses unchanged snapshots (the scanner sends `If-Modified-Since` and skips realms that have not changed).
* Public repositories get unlimited Actions minutes. A private repository's free quota (2,000 min/month) is **not**
  enough for a 10-minute schedule; use a public repo or a much longer interval.
* GitHub automatically disables scheduled workflows in public repositories after **60 days without repository
  activity**, and a disabled workflow ignores its schedule and manual dispatches alike (this stopped the scans for a
  month in late 2026). The daily price-summary commit keeps the repository active, so the cut-off no longer triggers.
  If those commits ever stop, the scan run turns red after three days with "Daily price summary is not being
  committed". If scanning does get disabled, open Actions → *Scan auctions and deploy*, click **Enable workflow**, then
  **Run workflow**.
* If a scan cannot download some realms it re-uses those realms' data from the previous deploy and marks them
  *stale* in the UI; if Blizzard's API is down entirely the workflow fails and the previous deployment stays live.
  A realm whose auction house has no data at all (a newly opened realm, for example) is treated as empty, not as a
  failure.

## Using the site

* **Items** – tick the BoEs you care about; the checkbox on each armour-type heading selects or clears that whole group. Counts next to each
  item show how many listings match your other filters.
* **Item level** – difficulty chips select whole upgrade tracks (LFR = Veteran, Normal = Champion, Heroic = Hero,
  Mythic = Myth) and can be combined; min/max item level gives fine control (upgraded items are decoded to their
  actual item level, e.g. Hero 3/6 = 311).
* **Secondary stats** – every stat has two toggle pairs. *Have* ✓/✕ says whether the item must have the stat or must
  not have it; *Major* ✓/✕ says whether the stat must be, or must not be, the item's **major** secondary (the one with
  the larger budget, listed first in the table). Raid BoEs always carry two secondaries.
  * Wanted (Have ✓) stats match by *Any of* ("rings that have crit on them") or *All of* ("rings with crit **and**
    haste"); "just crit and haste" = want both, then *exclude the rest*.
  * Have ✕: "crit but never versatility". Major ✓: "crit as the main stat" (only one stat can be it). Major ✕: "neither
    vers nor haste as the main stat", or with Have ✓ on the same stat, "crit only as the minor stat".
* **Tertiary** – Leech / Avoidance / Speed / Indestructible, plus *None* for items without one. Multiple selections
  mean "any of these".
* **Socket**, **Max buyout** (gold), **Realms** (multi-select) and column sorting work as you would expect. Filters are
  written to the URL, so a filtered view can be bookmarked or shared, and are remembered between visits.
* Click an item name to open it on **Undermine Exchange** for that realm and item level (price history and the
  realm's other listings); hover it for the **Wowhead tooltip** of that exact variant, or use the small *wowhead*
  link under the name.
* **Real-money cost columns.** Enter what you pay for gold in the header (currency and price per 1,000,000 gold; it is
  remembered in that browser). The *Your rate* column shows each buyout at that price, and the *Via token* column shows
  what the same gold would cost through WoW Tokens at the region's current token price (US$20, €20, ₩22,000 or NT$500
  per token). The line above the table shows both rates per million gold, so you can see which way is cheaper.

## Price history

The first scan of each UTC day appends one line per region to `history/<YYYY-MM>.ndjson` and commits it to the default
branch as `github-actions[bot]`. Each line is one JSON object:

```json
{"date":"2026-12-27","region":"eu","season":"midnight-s2","generatedAt":"2026-12-27T08:58:08.238Z",
 "snapshot":"2026-12-27T08:22:37.000Z","token":474490,"listings":14107,
 "items":{"271441":{"heroic":{"n":648,"min":10000,"med":45526,"sock":21991},"mythic":{"n":374,"min":99900,"med":326792,"sock":158000}}}}
```

`items` maps item id → difficulty (`lfr`, `normal`, `heroic`, `mythic`) → `n` listings, `min` cheapest buyout, `med`
median buyout and `sock` cheapest listing with a socket, all in gold; `token` is the WoW Token price in gold. (The
example is wrapped and shortened; real lines are unwrapped and list every item.) The files are also published with the
site under `history/`, so a price chart can be built on them later.

A day is recorded once, and only from a scan that read at least 90% of the realms. Besides being data, the daily
commit is what keeps the repository active for GitHub (see the note on the 60-day rule above).
`npm run history -- --data <scan output dir> --out history` runs the same step by hand.

## Local development

```bash
npm install
npm run mock-data     # writes sample data to public/data so the site works without API access
npm run dev           # http://localhost:5173
npm test              # unit tests (decoding, filters, scanner pipeline with a fake API)
npm run typecheck
```

To run a real scan locally, copy `.env.example` to `.env`, fill in the credentials and run
`npm run scan` (`--regions eu`, `--out dir`, `--concurrency N`, `--previous <url-or-dir>` and `--offline-bonuses`
are optional). The result lands in `public/data` and is picked up by `npm run dev`.

## Updating for a new season

Only the items in `src/shared/season.ts` are scanned. When a new raid tier starts:

1. Find the new BoE item ids (Wowhead's item search filtered by *Binds when equipped* + the new raid, or
   `npm run season:discover` which lists raid-context items on the auction houses that are not in the current list).
2. `npm run season:lookup -- <id> <id> ...` prints ready-to-paste entries (name, slot, icon, base item level).
3. Update `id`, `name`, `raid`, `patch`, `squishEra` and the `difficulties` table (the upgrade-track names and the item
   level each difficulty drops at) in `season.ts`, paste the items, and commit. The next scan uses the new list.

`src/shared/vendor/bonuses.compact.json` is an offline copy of Raidbots' bonus-id table used when raidbots.com is
unreachable during a scan; refresh it occasionally with `npm run bonuses:vendor`.

## Acknowledgements

Inspired by [WoWPay2Win](https://github.com/Trinovantes/WoWPay2Win). Item bonus data comes from
[Raidbots](https://www.raidbots.com/); tooltips and icons from [Wowhead](https://www.wowhead.com/). Not affiliated
with Blizzard Entertainment.
