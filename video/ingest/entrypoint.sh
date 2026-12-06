#!/bin/sh
# Starts the ingest: checks .env, hands the settings to relay.sh, then runs nginx.
set -eu

fail() { echo "ingest: $*" >&2; exit 1; }

[ -n "${INGEST_STREAM_KEY:-}" ] || fail "INGEST_STREAM_KEY is empty: set it in video/.env"
case "$INGEST_STREAM_KEY" in "<"*) fail "INGEST_STREAM_KEY still has the example value: set it in video/.env" ;; esac
[ "${#INGEST_STREAM_KEY}" -ge 16 ] || fail "INGEST_STREAM_KEY is too short: use at least 16 characters (openssl rand -hex 16)"
[ -n "${OWNCAST_STREAM_KEY:-}" ] || fail "OWNCAST_STREAM_KEY is empty: set it in video/.env"
case "$OWNCAST_STREAM_KEY" in "<"*) fail "OWNCAST_STREAM_KEY still has the example value: set it in video/.env" ;; esac

# nginx starts the relays without our environment, so write the settings to a file
# only root and nginx's user can read.
mkdir -p /run/relay /var/log/relay
quote() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }
(
    umask 027
    for v in INGEST_STREAM_KEY OWNCAST_RTMP_URL OWNCAST_STREAM_KEY MIXCLOUD_RTMP_URL MIXCLOUD_STREAM_KEY \
             AZURACAST_DJ_HOST AZURACAST_DJ_PORT AZURACAST_DJ_MOUNT AZURACAST_DJ_USER AZURACAST_DJ_PASSWORD AUDIO_BITRATE; do
        eval "val=\${$v:-}"
        echo "$v=$(quote "$val")"
    done > /run/relay/relay.env
)
chown -R root:www-data /run/relay
touch /var/log/relay/relay.log
chown www-data /var/log/relay/relay.log

echo "ingest: ready. OBS server rtmp://<this server>/live"
[ -n "${MIXCLOUD_STREAM_KEY:-}" ] && echo "ingest: video also goes to Mixcloud Live" || echo "ingest: Mixcloud Live is off (no MIXCLOUD_STREAM_KEY)"
[ -n "${AZURACAST_DJ_USER:-}" ] && echo "ingest: sound also goes to AzuraCast as $AZURACAST_DJ_USER" || echo "ingest: AzuraCast relay is off (no AZURACAST_DJ_USER)"

# Show the relays' messages in `docker compose logs ingest`
tail -n 0 -F /var/log/relay/relay.log &
exec nginx -g 'daemon off;'
