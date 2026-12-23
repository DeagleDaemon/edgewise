#!/usr/bin/env bash
# Manage Edgewise accounts on the server from your machine. Accounts are made by an administrator: nobody can sign themselves up.
#   deploy/admin.sh <ssh-host> list
#   deploy/admin.sh <ssh-host> create-user <email>       prints a password once
#   deploy/admin.sh <ssh-host> reset-password <email>    prints a new password once and signs that person out everywhere
#   deploy/admin.sh <ssh-host> disable <email> | enable <email> | delete-user <email>
#   deploy/admin.sh <ssh-host> audit [email] [days]      who signed in and what they did, newest first (default 30 days)
set -euo pipefail
host="${1:?usage: admin.sh ssh-host command [email]}"; shift
[ "$#" -ge 1 ] || { echo "usage: admin.sh ssh-host command [email]" >&2; exit 1; }
for a in "$@"; do [[ "$a" =~ ^[A-Za-z0-9@._+-]+$ ]] || { echo "Unexpected characters in '$a'." >&2; exit 1; }; done
# The settings file is readable by root and the edgewise user; the command runs as edgewise with only the database URL.
ssh -t "$host" "sudo bash -c 'set -a; . /etc/edgewise/env; set +a; cd /home/edgewise/app/mcp && exec sudo -u edgewise --preserve-env=DATABASE_URL node dist/admin.js $*'"
