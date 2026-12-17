# LG Home

An ad-free home screen for LG webOS TVs. It replaces LG's home with a quiet launcher for the seven streaming apps you actually use. Each app also gets a browse screen with trailers, critic and audience scores, a "Continue watching" row, and recommendations that learn from the scores you give.

It was built for and tested on a 2024 LG QNED75 running webOS 24. It installs as an ordinary developer app: no rooting, no firmware changes.

## Before and after

What the TV shows when it turns on. Both are real captures from the TV.

**Before:** LG's home, with a promotional banner, LG's own channels, and a row of apps you didn't ask for.

![LG's stock home screen](docs/screens/before.jpg)

**After:** the clock, your seven apps and Settings centered on the left, and on the right a list you can switch between three: what we think you'd like, what's trending across your services, and critics' favorites.

![The custom home screen](docs/screens/after.jpg)

**Resting on a pick:** after two seconds the left side becomes a preview with the trailer, every score and the description. When the trailer ends, the preview rests on the artwork for three seconds, fades out, and moves down to the next pick and its trailer (after the last pick it starts again from the top). Any button stops it moving on. The list on the right keeps scrolling, and you can score from here.

![A top pick's preview on the home screen](docs/screens/after-preview.jpg)

**Browsing an app:** select an app to see what's on it. Rest on a title for three seconds and its trailer plays; when it ends, the highlight moves right to the next title and plays that one, so trailers keep going until you press a button. The panel on the right shows the year, Series or Movie, and the genre, then switches between scores and a full description. If a row can't be loaded, it shows an **Open [service]** button instead, so the app is always one press away.

![Browsing Netflix with a trailer playing](docs/screens/after-browse.jpg)

## What it does

- **Seven apps.** Netflix, YouTube, Prime Video, HBO Max, Paramount+, Apple TV and Peacock, four to a row. There are no ads, banners or sponsored rows. The apps take the left 65% of the screen with 230px tiles, centered under the clock. Prime Video includes Amazon's US store and Prime Video Channels, not just titles included with Prime. Change the app list in `launcher/apps.js` and the matching app ids in `YOURS` in `tools/guard.py`.
- **Three lists on the right.** The right 35% of the home screen shows one of three lists, each title with the service it's on. Press Up from the top of the list to reach the For you, Trending and Critics tabs, then Left and Right to switch; the launcher remembers the one you chose.
  - **We think you'd like (For you):** the strongest recommendations across all your services, from your scores (see [Recommendations](#recommendations)).
  - **Trending everywhere:** every service's new and trending titles merged into one list, most popular on TMDB first.
  - **Critics' favorites:** the best-rated titles on each of your services, re-ranked by the critics (the average of Rotten Tomatoes critics and Metacritic, whichever a title has). The preview shows the critics' score, for example "HBO Max, 96% with critics". The list is worked out once every three days, so the first time takes a few seconds.

  Titles you've scored are left out of Trending and Critics' favorites. Scroll a list with Up and Down. Rest on a title for two seconds and the left side plays its trailer and shows the Rotten Tomatoes, IMDb, Metacritic and TMDB scores with the description below them. OK opens it in its app, and holding OK scores it (or press a number, 0 for 10). The list stays put while you score, with your score shown on each title. Picks come from around the world, not only English-language titles (Gomorrah, Dark, Money Heist and the like; anime only comes in when your scores ask for it), ranked by the same scores; whether one has an English dub depends on the service. The next time the home screen opens, the picks are recalculated with your new scores: titles you scored drop off, the rest are re-ranked, and new suggestions are tagged "New".
- **A browse screen for every app except YouTube.** Each one has three rows:
  - **New and trending:** recent titles on that service, from TMDB.
  - **Continue watching:** titles you opened from the launcher on that service. The row is hidden until you open something, so Down goes straight to the next row.
  - **We think you'd like:** recommendations built from your own scores (see [Recommendations](#recommendations)).
- **Trailers and scores on hover.** The highlighted title plays its trailer after three seconds, then moves on to the next title. The panel shows the Rotten Tomatoes critic and audience scores, IMDb, Metacritic and TMDB, the last shown as stars out of 5. Press Up to switch the panel to the full description.
- **Your own scores.** Hold OK on any title to score it from 1 to 10 in half points (7, 7.5, 8 and so on). Left and Right move half a point; the number keys jump to whole scores, with 0 for 10. After you watch something for 10 minutes or more, the launcher asks "How was it?" when you come back. Scores are saved to a SQLite database on your computer.
- **Home stays home.** A small watcher on your computer sends the TV back to this launcher whenever LG's home or an app that isn't yours comes up. That includes the Home button and the shortcut buttons on the remote.
- **Ads and tracking off.** `tools/debloat` turns off LG's home promotions, screensaver ads, ad cookies, content recommendations and Live Plus.

## How it fits together

```
 TV (webOS)                                Your computer (macOS)
 ┌──────────────────────────┐              ┌──────────────────────────────────┐
 │ local.home.launcher      │  HTTP :8787  │ server/ratings_server.py         │
 │  launcher/ (HTML/JS/CSS) ├─────────────►│  scores in data/ratings.db       │
 │                          │              │  /trailer page for YouTube embeds│
 │                          │              │                                  │
 │  foreground app changes  │  SSAP :3001  │ tools/guard.py                   │
 │  ◄───────────────────────┼──────────────┤  reopens the launcher when LG's  │
 │                          │              │  home or another app comes up    │
 └────────────┬─────────────┘              └──────────────────────────────────┘
              │ HTTPS
              ▼
   TMDB (titles, trailers, where to watch)
   MDBList (RT, IMDb, Metacritic scores)
```

- **`launcher/`** is the TV app: plain HTML, CSS and JavaScript with no framework or build step. It's laid out for 1920x1080 and driven entirely by the remote's arrows, OK and Back.
- **`server/ratings_server.py`** is one Python file using only the standard library. It stores scores and serves the trailer page. YouTube refuses to play embeds from a `file://` page (error 153), which is how webOS loads local apps, so the TV loads trailers through this small http page instead.
- **`tools/guard.py`** watches the TV's foreground app over LG's SSAP protocol and swaps LG's home back to the launcher.
- **`tools/ssap`, `tools/luna` and `tools/debloat`** are small helpers for talking to the TV.

The TV works without your computer: the launcher, browse screens and trailers from TMDB still load. While the computer is off you lose saved scores, trailers and the Home button guard.

## Requirements

- An LG webOS TV on the same network as your computer. Only webOS 24 has been tested; other recent versions will likely work.
- A Mac that stays on. The build and the background jobs use `launchd` and `ipconfig`. Linux works with small changes to `tools/build` and `tools/launchd/install`.
- [Node.js](https://nodejs.org/) 18 or later, for the LG CLI and the tests.
- Python 3.9 or later (the one that ships with macOS is fine).
- [uv](https://docs.astral.sh/uv/), to install [alga](https://github.com/Tenzer/alga), which pairs with the TV.
- A free [LG Developer](https://webostv.developer.lge.com/) account.
- Free API keys from [TMDB](https://www.themoviedb.org/settings/api) and [MDBList](https://mdblist.com/preferences/). Without keys the browse screens show built-in sample titles, which is enough to try the interface.

## Setup

### 1. Turn on Developer Mode on the TV

1. On the TV, install **Developer Mode** from the LG Content Store and sign in with your LG Developer account.
2. Turn on **Dev Mode Status** and **Key Server**. The TV restarts.
3. Note the TV's IP address and the passphrase shown in the Developer Mode app.

A Developer Mode session lasts 1000 hours (about 41 days). If it lapses, the launcher is removed and you install it again with step 5. The `dev.lg-home.devmode` job from step 6 renews it every day, so this shouldn't happen. To renew or check it by hand, run `tools/devmode-renew` or `tools/devmode-renew --check`. The script reads the session token from the TV and sends it only to LG's renewal service; it never prints or stores it.

### 2. Install the LG CLI and register the TV

```sh
npm install -g @webos-tools/cli
ares-setup-device --add tv --info "{'host':'<TV IP>','port':'9922','username':'prisoner'}"
ares-novacom --device tv --getkey        # enter the passphrase from the Developer Mode app
ares-device --device tv --system-info    # should print the TV's model and webOS version
```

The tools below use a device named `qned` in their examples. Use your own name (here `tv`) wherever you see it.

### 3. Pair with the TV for remote control

```sh
uv tool install alga
alga tv add tv <TV IP>                   # accept the prompt on the TV
alga remote send home                    # the TV should go to its home screen
```

The guard and the helper scripts use alga's stored pairing key (`~/.config/alga/config.json`) and run with alga's own Python.

### 4. Get the code and turn off LG's ads

```sh
git clone https://github.com/DanDo385/lg.git
cd lg
npm install                              # test dependencies only
tools/debloat                            # turns off ads, promotions and tracking
```

`tools/debloat` is safe to rerun. Firmware updates sometimes turn these settings back on.

### 5. Build and install the launcher

```sh
export TMDB_API_KEY=<your TMDB key>
export MDBLIST_API_KEY=<your MDBList key>
tools/build                              # writes launcher/config.js and dist/*.ipk
ares-install --device tv dist/local.home.launcher_1.0.0_all.ipk
ares-launch --device tv local.home.launcher
```

`tools/build` finds your computer's address on the home network and writes it into the app, so the TV can reach the ratings service. If it picks the wrong address, set `LG_HOME_HOST=<your computer's IP>`. Give your computer a fixed address in your router's settings, or rebuild whenever the address changes.

`launcher/config.js` holds your API keys and the ratings token. It is listed in `.gitignore`: don't commit it. The token is created once and kept in `~/.config/lg-home/token`.

### 6. Start the background jobs

```sh
tools/launchd/install
```

This installs three launchd agents. The first two start at login and restart if they stop. The third runs once a day:

| Agent | What it does | Log |
|---|---|---|
| `dev.lg-home.ratings` | Saves your scores in `data/ratings.db` and serves trailers | `~/Library/Logs/lg-home-ratings.log` |
| `dev.lg-home.guard` | Keeps the launcher in front | `~/Library/Logs/lg-home-guard.log` |
| `dev.lg-home.devmode` | Renews Developer Mode (`tools/devmode-renew`) | `~/Library/Logs/lg-home-devmode.log` |

The first time, macOS may ask whether Python can accept incoming connections. Allow it so the TV can reach the ratings service.

To check it all works, press Home on the remote. Within about a second the TV should come back to the launcher.

## Using it

**Search across streaming services.** Select the magnifying glass in the top-left corner, or press Up from the top row of apps, then OK. Enter a title and select its name to preview it on the first listed service, or select a specific service. The launcher plays the selected title’s trailer on the left when available. On the right are its scores and similar titles available on that same service. Selecting a similar title previews it; Back retraces your previews and returns to the same search result.

Choose **Open [service]** below the trailer when you want to watch. Only this step opens the streaming app and adds the title to Continue watching. It opens the app, not the title’s playback page. **More matches** checks the next page of search results.

Availability comes from TMDB's US listings. Search and recommendations include Prime subscriptions, Prime Video Channels, free titles and movies or series sold or rented by Amazon. Search labels paid store offers **Rent**, **Buy**, or **Rent or buy**. Opening the app does not make a purchase. Other services remain subscription-only; YouTube is not searched.

| Button | On the home screen | On a browse screen |
|---|---|---|
| Left and Right | Move between apps. Right from the end of a row goes to the list on the right, Left comes back. On the list tabs, switch between For you, Trending and Critics | Move along a row |
| Up and Down | Move between Search above the tiles, the app rows and Settings below them, or scroll the picks. Up from the first pick reaches the list tabs | Move between rows. Up from the top row reaches the Scores and About tabs |
| OK | Open the app's browse screen (YouTube opens directly), or open a pick in its app | Open the title in its app |
| Hold OK | Score the highlighted pick, 1 to 10 in half points | Score the title, 1 to 10 in half points |
| Back | Close a pick's preview | Return to the home screen |
| Home | Comes back to this launcher | Comes back to this launcher |

Power, Source (inputs), Settings and volume keep working as usual. The guard leaves Settings, inputs and system screens alone.

## Recommendations

"We think you'd like" learns from your scores (`launcher/lib/recommend.js`):

1. **Your taste.** Each score moves the title's genres up or down. 10 pulls hardest, 7 to 9 pull, 6 barely counts, and 5 or less pushes away. A half point (7.5) pulls halfway between its neighbours. Movie and series genres are mapped onto each other, so loving a sci-fi film also lifts sci-fi series.
2. **More like your favorites.** For each title you scored 7 or higher (up to 8), the launcher fetches TMDB's list of titles that people who liked it also liked. A title suggested by several of your favorites ranks higher.
3. **Only what's on that service.** Strong picks from outside the service's usual lists are checked against TMDB's "where to watch" data before they appear.
4. **The ranking** mixes those signals with each title's overall rating, and leaves out anything you've scored or opened.

The top of the right-hand panel says why a title is there, for example "Because you liked Interstellar". The row is rebuilt whenever your scores change. The home screen's "We think you'd like" list merges every service's recommendations into one list; a title on several services keeps its best showing.

## Development

```sh
npm test                                 # ratings service, recommender, and a full UI smoke test
tools/build --config                     # write config.js only, for a desktop preview
open launcher/index.html                 # works in Chrome at 1920x1080; arrows and Enter drive it
```

The UI smoke test drives the launcher in headless Chrome (through `puppeteer-core` and your installed Google Chrome) against a real ratings server on a temporary database. Set `SHOTS=<folder>` to save screenshots of each step.

| Path | Contents |
|---|---|
| `launcher/` | The TV app: `index.html`, `style.css`, `app.js` (router and keys), `screens/` and `lib/` |
| `launcher/apps.js` | The apps on the home screen and their TMDB "where to watch" provider ids |
| `server/` | The ratings service |
| `tools/` | Build, debloat, guard, launchd install, and SSAP and luna helpers |
| `tests/` | Python unit tests, recommender tests and the UI smoke test |
| `docs/screens/` | The screenshots above |

## Known limits

- **Remote buttons can't be fully disabled.** Without root, an app can't stop the Home button or the app shortcut buttons from doing something. The guard sends the TV straight back instead, so you may see LG's home for a moment.
- **The guard needs your computer.** If the computer is asleep or off, Home goes to LG's home until it comes back.
- **Developer Mode needs renewing.** A session lasts 1000 hours, and the daily job renews it while your computer is on (see step 1).
- **Some trailers can't be embedded.** When a video's owner blocks playback outside YouTube, the preview shows the title's artwork instead. YouTube's title bar and logo are cropped off, and captions are switched off.
- **A wrong TV clock stops trailers, artwork and scores.** After being off, the TV can come back with its clock years early, and every secure site then refuses its requests. While your computer is on, the home screen says so at launch. Set the date on the TV with the remote: Settings, General, System, Time & Date. It can't be set remotely.
- **Old scores were reset.** The first version used 1 to 5 stars; moving to 1 to 10 cleared them.
- **Scores come from MDBList.** Titles it doesn't know show "No score". The free plan allows 1,000 requests a day, and results are cached.

## Credits and notices

- Title data, artwork and trailers come from [TMDB](https://www.themoviedb.org/). This product uses the TMDB API but is not endorsed or certified by TMDB.
- Scores come from [MDBList](https://mdblist.com/).
- [alga](https://github.com/Tenzer/alga) pairs with and controls the TV.
- The [Bricolage Grotesque](https://github.com/ateliertriay/bricolage) font is under the SIL Open Font License (`launcher/fonts/OFL.txt`).
- LG, webOS, Netflix, YouTube, Prime Video, BritBox, HBO Max, Paramount+, Apple TV and Peacock are trademarks of their owners. Their icons are included only to identify the apps the launcher opens. This project is not affiliated with or endorsed by any of them.

## License

[MIT](LICENSE)
