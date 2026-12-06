# The ingest: nginx with its RTMP module receives the DJ's stream from OBS, and a small
# script (relay.sh) copies it to Owncast, Mixcloud Live and AzuraCast with ffmpeg.
FROM ubuntu:24.04

RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      nginx libnginx-mod-rtmp ffmpeg curl jq ca-certificates tzdata \
 && rm -rf /var/lib/apt/lists/* \
 && rm -f /etc/nginx/sites-enabled/default

COPY nginx.conf /etc/nginx/nginx.conf
COPY entrypoint.sh /usr/local/bin/entrypoint
COPY relay.sh /usr/local/bin/relay
COPY owncast-setup.sh /usr/local/bin/owncast-setup
RUN chmod 755 /usr/local/bin/entrypoint /usr/local/bin/relay /usr/local/bin/owncast-setup

EXPOSE 1935
ENTRYPOINT ["/usr/local/bin/entrypoint"]
