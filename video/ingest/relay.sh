#!/bin/sh
# Started by nginx (see nginx.conf) once per destination whenever a stream comes in:
#   relay owncast|mixcloud|azuracast <stream key>
# nginx stops it when the stream ends, and starts it again if it exits mid-stream
# (e.g. a destination was briefly unreachable).
set -u
target="$1"
name="$2"
. /run/relay/relay.env

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') [$target] $*" >> /var/log/relay/relay.log; }
urlencode() { jq -rn --arg v "$1" '$v|@uri'; }
# Keep this relay idle until nginx stops it at the end of the stream
idle() { exec sleep infinity; }

src="rtmp://127.0.0.1:1935/live/$name"

# Wrong key: the owncast relay disconnects the stream; the other two just wait to be stopped.
if [ "$name" != "$INGEST_STREAM_KEY" ]; then
    if [ "$target" = owncast ]; then
        log "refused a stream with the wrong stream key"
        curl -s -o /dev/null "http://127.0.0.1:8081/control/drop/publisher?app=live&name=$(urlencode "$name")"
    fi
    idle
fi

case "$target" in
    owncast)
        log "stream started, sending it to Owncast"
        exec ffmpeg -nostdin -hide_banner -loglevel error -i "$src" \
            -c copy -f flv "$OWNCAST_RTMP_URL/$OWNCAST_STREAM_KEY" 2>> /var/log/relay/relay.log
        ;;
    mixcloud)
        [ -n "$MIXCLOUD_STREAM_KEY" ] || idle
        log "sending the stream to Mixcloud Live"
        exec ffmpeg -nostdin -hide_banner -loglevel error -i "$src" \
            -c copy -f flv "$MIXCLOUD_RTMP_URL/$MIXCLOUD_STREAM_KEY" 2>> /var/log/relay/relay.log
        ;;
    azuracast)
        [ -n "$AZURACAST_DJ_USER" ] || idle
        mount="$AZURACAST_DJ_MOUNT"
        case "$mount" in /*) ;; *) mount="/$mount" ;; esac
        url="icecast://$(urlencode "$AZURACAST_DJ_USER"):$(urlencode "$AZURACAST_DJ_PASSWORD")@$AZURACAST_DJ_HOST:$AZURACAST_DJ_PORT$mount"
        log "sending the sound to AzuraCast as $AZURACAST_DJ_USER"
        exec ffmpeg -nostdin -hide_banner -loglevel error -i "$src" \
            -vn -c:a libmp3lame -b:a "${AUDIO_BITRATE:-320k}" -ar 44100 \
            -content_type audio/mpeg -legacy_icecast 1 -ice_name "Radio Brodo" \
            -f mp3 "$url" 2>> /var/log/relay/relay.log
        ;;
    *)
        log "unknown destination: $target"
        idle
        ;;
esac
