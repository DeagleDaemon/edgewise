#!/usr/bin/env bash
# One-time setup of Edgewise on the existing Amazon Linux 2023 instance that already runs Caddy and MySQL for other sites.
# Caddy serves the built files from /var/www/edgewise/current, but only to signed-in people: it asks the Edgewise service
# (mcp/, a small Node service on 127.0.0.1:8787) before every page. The same service handles sign-in at /api and the MCP
# endpoint at /mcp, and keeps accounts in a MySQL database of its own. No port to open. Safe to run again.
# Order for the first time accounts are introduced: run deploy/deploy.sh first (it builds the service), then this. Run on the server, with DOMAIN's A record pointing at the Elastic IP:
#   sudo DOMAIN=edgewise.nulldev.co.za ./setup-server.sh
# Until DOMAIN resolves to this server the Caddy site is not enabled (Caddy would only fail to get a certificate and retry);
# add the DNS record and run this again.
set -euo pipefail

DOMAIN="${DOMAIN:-edgewise.nulldev.co.za}"
REPO_URL="${REPO_URL:-https://github.com/DeagleDaemon/edgewise.git}"
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
command -v caddy >/dev/null || { echo "Caddy is not installed: install it first (Edgewise only adds a site to an existing Caddy)." >&2; exit 1; }
command -v mysql >/dev/null && systemctl is-active --quiet mysqld || { echo "MySQL is not running here: Edgewise keeps its accounts in the MySQL that the payments app set up." >&2; exit 1; }
command -v git >/dev/null || dnf install -y git
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  echo "Node 20 or newer is needed to build." >&2; exit 1
fi

id edgewise >/dev/null 2>&1 || useradd -m edgewise
[ -d /home/edgewise/app/.git ] || sudo -u edgewise git clone "$REPO_URL" /home/edgewise/app
mkdir -p /var/www/edgewise/releases && chown -R edgewise:edgewise /var/www/edgewise && chmod 755 /var/www /var/www/edgewise

# Accounts live in a database and user of their own, made the way the payments app's are. The URL stays in /root/edgewise-db-url
# and in the service's settings file, readable by root and the edgewise user only, and never printed.
secret() { echo "$(openssl rand -hex 24)Q-x"; }
if [ ! -f /root/edgewise-db-url ]; then
  pass=$(secret)
  mysql --defaults-file=/root/.my.cnf -e "CREATE DATABASE IF NOT EXISTS edgewise CHARACTER SET utf8mb4;
    CREATE USER IF NOT EXISTS 'edgewise'@'localhost' IDENTIFIED BY '$pass';
    ALTER USER 'edgewise'@'localhost' IDENTIFIED BY '$pass';
    GRANT ALL ON edgewise.* TO 'edgewise'@'localhost';"
  (umask 077 && echo "mysql://edgewise:$pass@127.0.0.1:3306/edgewise" > /root/edgewise-db-url)
fi
mkdir -p /etc/edgewise && chown root:edgewise /etc/edgewise && chmod 750 /etc/edgewise
if [ ! -f /etc/edgewise/env ]; then
  (umask 027 && printf 'DATABASE_URL=%s\nPUBLIC_ORIGIN=https://%s\n' "$(cat /root/edgewise-db-url)" "$DOMAIN" > /etc/edgewise/env)
  chown root:edgewise /etc/edgewise/env && chmod 640 /etc/edgewise/env
fi

# The MCP server runs as the unprivileged edgewise user with a memory cap, on loopback only (Caddy is the only way in).
# PNG export needs fonts on the server, so install one.
dnf install -y dejavu-sans-fonts dejavu-sans-mono-fonts >/dev/null
cat > /etc/systemd/system/edgewise-mcp.service <<EOT
[Unit]
Description=Edgewise MCP server
After=network.target mysqld.service
Wants=mysqld.service

[Service]
User=edgewise
EnvironmentFile=/etc/edgewise/env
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
	root * /var/www/edgewise/current
	handle /mcp {
		request_body {
			max_size 128KB
		}
		reverse_proxy 127.0.0.1:8787
	}
	handle /api/* {
		request_body {
			max_size 16KB
		}
		reverse_proxy 127.0.0.1:8787
	}
	# The sign-in page is the only page served to someone who is not signed in.
	handle /login {
		rewrite * /login.html
		header Cache-Control "no-cache"
		file_server
	}
	# Every other file: the service says yes (200) or sends the visitor to /login. If the service is down nobody gets in.
	handle {
		forward_auth 127.0.0.1:8787 {
			uri /api/auth
		}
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
