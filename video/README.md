# Radio Brodo live video

DJs stream video from OBS to one address. The server passes it on to three places:

```
OBS ──▶ ingest (rtmp://video.radiobrodo.com/live) ──┬─▶ Owncast ──▶ the player on radiobrodo.com
                                                    ├─▶ Mixcloud Live (same video, untouched)
                                                    └─▶ AzuraCast as a live DJ (the sound, for the radio stream)
```

- **Owncast** shows the video on the website. While it's live, the home page swaps the bowl for a
  big screen with the show's name; visitors press play to watch, or "sound only" for the radio.
- **Mixcloud Live** gets the same video, untouched, at the same time.
- **AzuraCast** gets the sound as a live DJ, so the radio stream, its listeners and its recordings
  carry the same set.
- The video is passed through as the DJ sends it, never re-encoded, so it barely uses the server's
  processor.
- A stream with the wrong stream key is cut off straight away.

It runs as two Docker containers next to AzuraCast and the chat: `radiobrodo-owncast` and
`radiobrodo-ingest` (nginx with its RTMP module, plus ffmpeg to copy the stream).
The deploy on push doesn't touch them; you start them once by hand (below).

## Set it up (once)

### 1. Domain and firewall

- At your domain provider, add an **A record** for `video` pointing to the server's IP (the same IP as `radiobrodo.com`).
- Open **TCP port 1935** on the server (that's where OBS connects), both in the server's firewall
  (e.g. `sudo ufw allow 1935/tcp`) and in your hosting provider's firewall if it has one.

### 2. AzuraCast: a DJ account for the relay

In AzuraCast, on the Radio Brodo station:

1. **Profile → Edit Profile → Streamers/DJs**: make sure **Allow Streamers / DJs** is on.
   **Record Live Broadcasts** here keeps a copy of every set (optional, but handy for Mixcloud uploads).
2. **Live Streaming → Streamer/DJ Accounts → Add Streamer**: username e.g. `video-relay`,
   a strong password, display name `Radio Brodo` (the site shows this name if someone goes live
   outside the schedule).
3. In the **Connection Information** box on that page, note the **port** and **mount** for Icecast clients.

### 3. Mixcloud Live

On mixcloud.com/live/new (needs Mixcloud Pro), fill in the stream details once and copy the
**stream key**. Mixcloud keeps the same key until you reset it. Before each show, update the
title there if you want; it keeps the last details as the default.

### 4. Start it on the server

```bash
cd ~/website/video
cp .env.example .env
nano .env                                  # fill everything in (see the notes in the file)
docker compose up -d --build
docker compose exec ingest owncast-setup   # stream key, no re-encoding, new admin password, player look
docker compose logs ingest                 # should end with "ingest: ready"
```

`.env` and `owncast-data/` are ignored by git, so deploys never touch them.
To make the two random keys: `openssl rand -hex 16`.

### 5. Nginx Proxy Manager

Find Owncast's address on the proxy network (same idea as the chat server):

```bash
docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' radiobrodo-owncast
```

It prints two IPs; use the one on `proxy_network` (the same 172.x.0.x range as the chat's).

**a. The video page.** Add Proxy Host → domain `video.radiobrodo.com`, scheme `http`,
forward to that IP, port `8080`, turn on **Websockets Support** and **Block Common Exploits**.
SSL tab: request a new certificate, **Force SSL**, **HTTP/2**.

**b. The website's "is the video live?" check.** Edit the `radiobrodo.com` proxy host →
**Advanced** tab, and add this next to the `/chat` block (same IP as above):

```nginx
location = /owncast-status {
    proxy_pass http://172.19.0.Y:8080/api/status;
}
```

Check it: https://radiobrodo.com/owncast-status should show a line starting with `{"serverTime"`.

If you recreate the Owncast container and its IP changes, update it in both places.

### 6. OBS settings for DJs

**Settings → Stream**
- Service: **Custom…**
- Server: `rtmp://video.radiobrodo.com/live`
- Stream Key: the `INGEST_STREAM_KEY` from `.env`

**Settings → Output** (Output Mode: Advanced) → Streaming
- Encoder: x264, or the computer's hardware H.264 encoder
- Rate Control: **CBR**, Bitrate **3000 Kbps**
- Keyframe Interval: **2 s**
- Audio tab: bitrate **320**

**Settings → Video**
- Output (Scaled) Resolution: **1280×720**
- Common FPS Values: **30**

These fit Mixcloud Live's limits (720p, 30 fps, 2-second keyframes), and Owncast plays exactly what
OBS sends. The DJ's internet upload needs to handle about 3.5 Mbps steadily.

### 7. Try it

Start streaming in OBS, then:

- **The ingest:** `docker compose logs -f ingest` shows three lines: Owncast, Mixcloud Live and AzuraCast.
- **Owncast:** https://video.radiobrodo.com plays the video.
- **The website:** within 15 seconds, radiobrodo.com swaps the bowl for the video screen.
- **AzuraCast:** shows the `video-relay` DJ as live.
- **Mixcloud Live:** shows the stream.

Stop streaming, and everything goes back to normal on its own.

## Good to know

- **Owncast admin:** https://video.radiobrodo.com/admin. User `admin`, password `OWNCAST_ADMIN_PASSWORD` from `.env`.
  The stream title set there shows on the website when someone streams outside the schedule.
- **Something not working?** `docker compose logs ingest` shows each stream, wrong keys and
  destinations that refuse the connection (wrong Mixcloud key, wrong AzuraCast DJ password).
- **Skip Mixcloud or AzuraCast:** empty `MIXCLOUD_STREAM_KEY` or `AZURACAST_DJ_USER` in `.env`,
  then `docker compose up -d` again.
- **Changed the stream key or anything in `.env`?** Run `docker compose up -d` (and
  `docker compose exec ingest owncast-setup` if you changed an Owncast setting).
- **Upgrading Owncast:** change the version in `docker-compose.yml`, run `docker compose pull && docker compose up -d`,
  then `docker compose exec ingest owncast-setup` again, and check the player still fills the screen on the website.
- **Turning the video off on the website:** in `javascript/script.js`, set `SETTINGS.video.page` to `''`.
- **Encryption:** RTMP isn't encrypted, as is usual for streaming. Treat the stream key like a
  password, and change it if it leaks.
