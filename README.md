# Radio Brodo

The website for Radio Brodo, a community web radio based in Turin, Italy. Everything goes in the pot.

## How it works

A small static site (plain HTML/CSS/vanilla JS) plus a tiny Node chat
backend. The pages are served straight from disk, the streaming/broadcast side lives in
[AzuraCast](https://www.azuracast.com/), and a few things are pulled live in the browser:

- **On air / off air** — polled from the AzuraCast API (`/api/nowplaying/2`) and the schedule.
- **This week's schedule** (home page) — read from a shared Google Sheet (via [opensheet](https://github.com/benborgers/opensheet)),
  which is also the source of truth for live show/DJ names. Residents come from its "Residents" tab.
- **Archive** — fetched from the Mixcloud API, played in a player docked at the bottom.
- **Chat** — a self-hosted WebSocket server in [`server/`](server/).
- **Live video** — [Owncast](https://owncast.online), plus a relay that also sends each video
  stream to Mixcloud Live and its sound to AzuraCast. Set up in [`video/`](video/README.md).

Navigation is a lightweight SPA: clicking an internal link swaps the `#app-frame` element via
`history.pushState` instead of a full reload, so the live stream, the archive player and the chat
keep going across pages. Anything that must survive navigation — the header, the phone menu, the
footer, the `<audio>` element, the archive player and the chat drawer — lives *outside* `#app-frame`.

### On air or off air

- While a show in the schedule sheet is running (from its Start to its End) the site is
  **on air**: the bowl on the home page shows the show, and the "listen live" buttons appear.
  A break of up to 30 minutes between two sets still counts as on air, so it doesn't flicker.
- If a DJ connects to AzuraCast, the site is on air with their name, even outside the schedule.
- While the Owncast video is live, the site is on air too, and the home page swaps the bowl
  (and the phone's on-air card) for a video screen with the show's name under it.
- The rest of the time it's **off air**: "the broth is resting", when the next live is (e.g.
  "today, 19:00") with a countdown, and a button that plays the latest set from the archive.

## Changing things

| To change… | Edit |
| --- | --- |
| Instagram, Mixcloud, donate link, email, stream address, Mixcloud account, sheet, timezone | the `SETTINGS` block at the top of `javascript/script.js` (an empty link hides it everywhere) |
| Shows | the "Schedule" tab of the Google Sheet: `Date` (YYYY-MM-DD) or `Day` (Monday…), `Start`, `End`, `Show`, `DJ` — times in Italian time |
| Residents | the "Residents" tab: `Name`, `Slug`, `City`, `Aliases`, `Photo`, `Instagram`, `Mixcloud`, `Bio`. Photos go in `css/pictures/residents/<slug>.avif` |
| Guests' faces on the schedule | `guests` in `SETTINGS`: their name as written in the sheet's DJ column, and a square photo in `css/pictures/guests/`. Guests don't get a residents page |
| Live video address, or switching it off | `SETTINGS.video` in `javascript/script.js` (`page: ''` turns it off) |
| Colours, fonts, spacing | the tokens at the top of `css/style.css` |
| Header, menu, footer, chat, player | they're repeated in every page (index, residents, resident, past-shows, about): change all five the same way |

## Repo structure

```
index.html, residents.html, resident.html,     the five pages (each has its own <head>;
past-shows.html, about.html                     the shared header/footer/chat/player are repeated)
schedule.html                                   redirect to /#schedule (old links keep working)
css/style.css                                   all styles (design tokens up top)
css/fonts/                                      Brodino 2, Brodino 2 Color, Bricolage Grotesque, DM Mono
css/pictures/                                   logo, illustrations, the chequered strip, doodles, icons,
                                                resident photos
javascript/script.js                            everything: SETTINGS, player, on air/off air, schedule,
                                                archive, residents, SPA nav, and the chat client
manifest.json                                   PWA manifest
server/                                         the live-chat WebSocket backend (see its README)
video/                                          Owncast + the stream relay for live video (see its README)
.github/workflows/deploy.yaml                   deploy on push to main
```

## Running locally

Serve the repo root with any static server, e.g.:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000/index.html`. The clean URLs (`/residents`) are resolved in
production by nginx; locally, open the `.html` files directly (e.g. `residents.html`). The SPA
nav to sub-pages works, but refreshing on a clean URL won't. Locally the AzuraCast API and the
stream aren't there, so the site decides on air / off air from the sheet alone.

For the chat, run the backend too (see [`server/README.md`](server/README.md)):

```bash
cd server && npm install && node chat.js
```

The frontend auto-connects to `ws://localhost:8081/chat` when it detects localhost.

## Deployment

Pushing to `main` triggers [`.github/workflows/deploy.yaml`](.github/workflows/deploy.yaml),
which SSHes into the VPS, `git pull`s into `~/website`, and runs `docker compose up -d --build`
for the chat container. The site is served by **Nginx Proxy Manager** (which also fronts
AzuraCast and terminates TLS). Chat-specific deploy/proxy details are in
[`server/README.md`](server/README.md).

## Switching over from Radio Mantis

This repo started as a copy of the Radio Mantis site, and some services still point at Radio Mantis.
Go through this list once:

1. **GitHub secrets.** In this repo's Settings → Secrets and variables → Actions, add
   `VPS_HOST`, `VPS_USERNAME` and `VPS_SSH_KEY` (the deploy workflow needs them; secrets aren't copied with the code).
2. **The VPS checkout.** On the VPS, point `~/website` at this repo:
   `cd ~/website && git remote set-url origin https://github.com/radiobrodo/onlinebrodo.git && git pull origin main`
   (or deploy Radio Brodo to its own folder if Radio Mantis should stay online).
3. **Domain.** In Nginx Proxy Manager, add a proxy host for the Radio Brodo domain (same settings as the
   Radio Mantis one, including the `/chat` location), and redirect radiomantis.com to it if you want.
4. **Domain in the pages.** The pages use `https://radiobrodo.com` as a placeholder in their `og:url`,
   `og:image` and `canonical` tags. Search and replace it in the six `.html` files if the domain is different.
5. **Chat origins.** In `server/.env` on the VPS, set
   `CHAT_ALLOWED_ORIGINS=https://<your domain>,https://www.<your domain>` (see `server/.env.example`),
   or the chat refuses connections from the new domain.
6. **Accounts and links.** In `SETTINGS` (top of `javascript/script.js`): Instagram, Mixcloud, donate and email
   are still Radio Mantis's. Change them when the Radio Brodo ones exist. `mixcloudUser` is the account the
   archive is read from. The same links are also written in the pages' HTML as a fallback for visitors without
   JavaScript; the script overwrites them on load.
7. **Stream.** `SETTINGS.stream` is `/listen/radiomantis/radio.mp3` (the AzuraCast station's short name).
   If you rename the station in AzuraCast, change it here.
8. **Sheet.** `SETTINGS.sheetId` is the Radio Mantis schedule sheet. Make a copy for Radio Brodo if you
   want a separate one, share it as "anyone with the link can view", and put its ID here.
9. **Chat container.** The container is still called `radiomantis-chat`, because Nginx Proxy Manager
   forwards `/chat` to that name. You can rename it in `server/docker-compose.yml` and NPM together.

## License

[GPL-3.0](LICENSE).

### When you change css/style.css or javascript/script.js

Bump the `?v=` number on the `style.css` / `script.js` links in every page
(index, residents, resident, past-shows, about). Browsers keep their saved copy
of these files otherwise, and returning visitors would get new pages with old code.
