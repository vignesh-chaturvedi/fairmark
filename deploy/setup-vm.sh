#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 VM for Fairmark: swap, Node 26, Caddy.
# Usage (on the VM): bash setup-vm.sh <public-hostname>
set -euo pipefail
HOST="${1:?usage: setup-vm.sh <public-hostname>}"

# 2 GB swap so `next build` fits on a 2 GB machine.
if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile >/dev/null
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

sudo apt-get update -qq
sudo apt-get install -y -qq ca-certificates curl gnupg debian-keyring debian-archive-keyring apt-transport-https >/dev/null

# Node.js 26 (NodeSource, the official Node.js package repository for Debian/Ubuntu).
if ! node -v 2>/dev/null | grep -q '^v26'; then
  curl -fsSL https://deb.nodesource.com/setup_26.x | sudo -E bash - >/dev/null
  sudo apt-get install -y -qq nodejs >/dev/null
fi

# Caddy (official apt repository) for automatic HTTPS.
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  sudo apt-get update -qq
  sudo apt-get install -y -qq caddy >/dev/null
fi

sudo tee /etc/caddy/Caddyfile >/dev/null <<EOF
${HOST} {
	encode gzip
	reverse_proxy 127.0.0.1:3000
}
EOF
sudo systemctl reload caddy || sudo systemctl restart caddy

sudo mkdir -p /opt/fairmark
sudo chown "$USER":"$USER" /opt/fairmark

echo "node $(node -v), npm $(npm -v), $(caddy version | cut -d' ' -f1), swap $(free -h | awk '/Swap/ {print $2}')"
