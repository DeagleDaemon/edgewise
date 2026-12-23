#!/usr/bin/env bash
# Deploy from your machine: pull the code on the server, build, and switch the site to the new build.
#   deploy/deploy.sh <ssh-host> [git-ref]
# The ref defaults to main; use a tag (v0.1.0) or a commit to roll back. The argument is an ssh host (see ~/.ssh/config).
set -euo pipefail

host="${1:?usage: deploy.sh ssh-host [git-ref]}"
ref="${2:-main}"
domain="${DOMAIN:-edgewise.nulldev.co.za}"

ssh "$host" REF="$ref" DOMAIN="$domain" bash -s <<'REMOTE'
set -euo pipefail
release=$(sudo -u edgewise env REF="$REF" bash -c '
  set -e
  cd ~/app
  git fetch --tags origin >&2
  git checkout --detach "origin/$REF" 2>/dev/null || git checkout --detach "$REF"
  npm ci >&2
  npm run build >&2
  dir=/var/www/edgewise/releases/$(date +%Y%m%d%H%M%S)-$(git rev-parse --short HEAD)
  mkdir -p "$dir" && cp -a dist/. "$dir"/
  echo "$dir"
' | tail -n 1)
# Switch in one step: the symlink is renamed over the old one, so a visitor never sees a half-copied site.
sudo -u edgewise ln -sfn "$release" /var/www/edgewise/current.new
sudo -u edgewise mv -T /var/www/edgewise/current.new /var/www/edgewise/current
# Keep the last three builds for a quick roll back.
sudo -u edgewise bash -c 'ls -1dt /var/www/edgewise/releases/* | tail -n +4 | xargs -r rm -rf --'
test -f /var/www/edgewise/current/index.html && echo "Live: $release"
# Asked from the server, so a stale DNS cache on your machine cannot give a false alarm.
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "https://$DOMAIN/" || true)
echo "GET https://$DOMAIN/ : $code"
[ "$code" = 200 ] || { echo "Not answering: check the DNS record and that setup-server.sh switched the site on." >&2; exit 1; }
REMOTE
echo "Deployed $ref."
