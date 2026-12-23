#!/usr/bin/env bash
# One-time setup of Edgewise on the existing Amazon Linux 2023 instance that already runs Caddy for other sites.
# Edgewise is a static site: Caddy serves the built files from /var/www/edgewise/current. The one process is the MCP server
# (mcp/), a small Node service on 127.0.0.1:8787 that Caddy proxies at /mcp; no database and no port to open. Safe to run again. Run on the server, with DOMAIN's A record pointing at the Elastic IP:
#   sudo DOMAIN=edgewise.nulldev.co.za ./setup-server.sh
# Until DOMAIN resolves to this server the Caddy site is not enabled (Caddy would only fail to get a certificate and retry);
# add the DNS record and run this again.
set -euo pipefail

DOMAIN="${DOMAIN:-edgewise.nulldev.co.za}"
REPO_URL="${REPO_URL:-https://github.com/DeagleDaemon/edgewise.git}"
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
command -v caddy >/dev/null || { echo "Caddy is not installed: install it first (Edgewise only adds a site to an existing Caddy)." >&2; exit 1; }
command -v git >/dev/null || dnf install -y git
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  echo "Node 20 or newer is needed to build." >&2; exit 1
fi

id edgewise >/dev/null 2>&1 || useradd -m edgewise
[ -d /home/edgewise/app/.git ] || sudo -u edgewise git clone "$REPO_URL" /home/edgewise/app
mkdir -p /var/www/edgewise/releases && chown -R edgewise:edgewise /var/www/edgewise && chmod 755 /var/www /var/www/edgewise

# The MCP server runs as the unprivileged edgewise user with a memory cap, on loopback only (Caddy is the only way in).
# PNG export needs fonts on the server, so install one.
dnf install -y dejavu-sans-fonts dejavu-sans-mono-fonts >/dev/null
cat > /etc/systemd/system/edgewise-mcp.service <<EOT
[Unit]
Description=Edgewise MCP server
After=network.target

[Service]
User=edgewise
WorkingDirectory=/home/edgewise/app/mcp
ExecStart=$(command -v node) dist/http.js
Environment=NODE_ENV=production PORT=8787 HOST=127.0.0.1
Environment="EDGEWISE_FONT=DejaVu Sans" "EDGEWISE_MONO_FONT=DejaVu Sans Mono"
Restart=on-failure
RestartSec=2
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=read-only
PrivateTmp=true
MemoryMax=384M
TasksMax=64

[Install]
WantedBy=multi-user.target
EOT
systemctl daemon-reload
systemctl enable edgewise-mcp >/dev/null 2>&1
[ -f /home/edgewise/app/mcp/dist/http.js ] && systemctl restart edgewise-mcp || echo "The MCP service starts after the first deploy builds it."

# The site block lives in its own file, pulled in by one import line, so the main Caddyfile's own block is left alone.
mkdir -p /etc/caddy/sites
cat > /etc/caddy/sites/edgewise.caddy.new <<EOT
$DOMAIN {
	encode gzip
	header {
		X-Content-Type-Options nosniff
		Referrer-Policy strict-origin-when-cross-origin
		X-Frame-Options DENY
	}
	handle /mcp {
		request_body {
			max_size 128KB
		}
		reverse_proxy 127.0.0.1:8787
	}
	handle {
		root * /var/www/edgewise/current
		@assets path /assets/*
		header @assets Cache-Control "public, max-age=31536000, immutable"
		@page not path /assets/*
		header @page Cache-Control "no-cache"
		file_server
	}
}
EOT

mine=$(getent hosts "$DOMAIN" | awk '{print $1}' | head -1 || true)
here=$(curl -fsS --max-time 10 https://checkip.amazonaws.com | tr -d '[:space:]' || true)
if [ -z "$mine" ] || [ "$mine" != "$here" ]; then
  mv /etc/caddy/sites/edgewise.caddy.new /etc/caddy/sites/edgewise.caddy.pending
  echo "$DOMAIN resolves to '${mine:-nothing}', this server is '$here'."
  echo "Add the DNS A record, then run this again to switch the site on. Nothing in Caddy has changed."
  exit 0
fi

rm -f /etc/caddy/sites/edgewise.caddy.pending
mv /etc/caddy/sites/edgewise.caddy.new /etc/caddy/sites/edgewise.caddy
cp -a /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak-$(date +%Y%m%d%H%M%S)"
grep -q '^import /etc/caddy/sites/\*\.caddy' /etc/caddy/Caddyfile || printf '\nimport /etc/caddy/sites/*.caddy\n' >> /etc/caddy/Caddyfile
# Check the whole config before reloading, so a mistake never takes the payments site down. Reload keeps connections open.
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl reload caddy
echo "Caddy now serves https://$DOMAIN (the certificate is issued on the first request). Next: deploy/deploy.sh from your machine."
