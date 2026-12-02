#!/usr/bin/env bash
# Push the current working tree to the VM, build it there and (re)start the
# web app and recorder services.
#
#   GCP_PROJECT=<project-id> deploy/deploy.sh
#
# Optional: GCP_ZONE (default us-central1-a), VM_NAME (default fairmark).
set -euo pipefail
PROJECT="${GCP_PROJECT:?set GCP_PROJECT to your Google Cloud project id}"
ZONE="${GCP_ZONE:-us-central1-a}"
VM="${VM_NAME:-fairmark}"
cd "$(dirname "$0")/.."

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
# Everything git would track (committed or not), never ignored files like .env.local or node_modules.
# COPYFILE_DISABLE stops macOS tar adding ._* metadata files.
git ls-files -co --exclude-standard -z | COPYFILE_DISABLE=1 tar --null -T - -czf "$TMP/app.tgz"

ssh_vm() { gcloud compute ssh "$VM" --project "$PROJECT" --zone "$ZONE" --quiet --command "$1"; }
scp_vm() { gcloud compute scp "$1" "$VM:$2" --project "$PROJECT" --zone "$ZONE" --quiet; }

scp_vm "$TMP/app.tgz" /tmp/fairmark-app.tgz
scp_vm .env.local /opt/fairmark/.env.local

ssh_vm '
  set -euo pipefail
  chmod 600 /opt/fairmark/.env.local
  tar -xzf /tmp/fairmark-app.tgz -C /opt/fairmark && rm /tmp/fairmark-app.tgz
  cd /opt/fairmark
  npm ci --no-audit --no-fund --loglevel=error
  npm run build
  for s in fairmark-web fairmark-recorder; do
    sed "s/__USER__/$USER/" deploy/$s.service | sudo tee /etc/systemd/system/$s.service >/dev/null
  done
  sudo systemctl daemon-reload
  sudo systemctl enable fairmark-web fairmark-recorder >/dev/null 2>&1
  sudo systemctl restart fairmark-web fairmark-recorder
  sleep 3
  systemctl is-active fairmark-web fairmark-recorder caddy
'
