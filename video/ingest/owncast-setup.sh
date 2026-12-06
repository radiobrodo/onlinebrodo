#!/bin/sh
# One-time Owncast setup, run from the video folder after the first start:
#   docker compose exec ingest owncast-setup
# Sets the stream key the ingest uses, passes the DJ's video through untouched (no re-encoding,
# so it barely uses the server's CPU), names the server, turns Owncast's own chat off (the
# website has its own) and replaces the default admin password. Safe to run again.
set -eu

url="${OWNCAST_ADMIN_URL:-http://owncast:8080}"
new_pw="${OWNCAST_ADMIN_PASSWORD:-}"
[ -n "$new_pw" ] || { echo "Set OWNCAST_ADMIN_PASSWORD in video/.env first, then run: docker compose up -d" >&2; exit 1; }
case "$new_pw" in "<"*|abc123) echo "Choose a real OWNCAST_ADMIN_PASSWORD in video/.env (not the example or abc123)" >&2; exit 1 ;; esac

# First run: the password is still Owncast's default. Later runs: it's already ours.
pw=""
for try in abc123 "$new_pw"; do
    if [ "$(curl -s -o /dev/null -w '%{http_code}' -u "admin:$try" "$url/api/admin/status")" = 200 ]; then pw="$try"; break; fi
done
[ -n "$pw" ] || { echo "Can't log in to Owncast with abc123 or OWNCAST_ADMIN_PASSWORD. Is it running? (docker compose ps)" >&2; exit 1; }

set_value() {
    body=$(jq -cn --argjson v "$2" '{value: $v}')
    result=$(curl -s -u "admin:$pw" -X POST -H 'Content-Type: application/json' -d "$body" "$url/api/admin/config/$1")
    if [ "$(printf '%s' "$result" | jq -r '.success // false' 2>/dev/null)" = true ]; then
        echo "  ok: $3"
    else
        echo "  FAILED: $3 ($result)" >&2
        exit 1
    fi
}

echo "Setting up Owncast at $url"
set_value name '"Radio Brodo"' "name"
set_value serversummary '"Live from Radio Brodo, a community web radio in Turin."' "description"
[ -n "${OWNCAST_SERVER_URL:-}" ] && set_value serverurl "$(jq -cn --arg v "$OWNCAST_SERVER_URL" '$v')" "address ($OWNCAST_SERVER_URL)"
set_value streamkeys "$(jq -cn --arg k "$OWNCAST_STREAM_KEY" '[{key: $k, comment: "Radio Brodo ingest"}]')" "stream key"
set_value video/streamoutputvariants \
    '[{"name":"As sent by the DJ","videoPassthrough":true,"audioPassthrough":true,"framerate":30,"videoBitrate":3000,"cpuUsageLevel":1}]' \
    "video passed through without re-encoding"
set_value chat/disable 'true' "Owncast's own chat off (the website has one)"
# Owncast's embedded player normally takes only 3/4 of its frame and adds a status line;
# this makes the video fill the website's screen. (Replaces any custom CSS set in Owncast's admin.)
css='/* Radio Brodo website: in the embedded player, the video fills the whole frame and the status line is hidden */
.video-embed { --player-container-height: 100vh; --status-bar-height: 0px; }
.video-embed #player { height: 100vh !important; max-height: 100vh !important; }
.video-embed [class*="Statusbar-module"] { display: none !important; }'
set_value customstyles "$(jq -cn --arg v "$css" '$v')" "embedded player fills the website's screen"
if [ "$pw" != "$new_pw" ]; then
    set_value adminpass "$(jq -cn --arg v "$new_pw" '$v')" "admin password changed from the default"
fi
echo "Done. Owncast admin: ${OWNCAST_SERVER_URL:-$url}/admin (user: admin, password: OWNCAST_ADMIN_PASSWORD from .env)"
