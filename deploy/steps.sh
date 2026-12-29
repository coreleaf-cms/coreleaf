#!/bin/sh
# The steps of the guide "Running in production" (apps/docs), run as root on
# Debian. The guide shows each step from this file, which the release archive
# carries as deploy/steps.sh (ADR 0061). CI runs, in a clean Debian container,
# the steps a container can run, from the archive alone:
#
#   VERSION=<version> sh deploy/steps.sh node user release env config unit
#
# `release` and `update` read, in the current folder, the archive
# `coreleaf-$VERSION-linux-x64.tar.gz` and its `SHA256SUMS`. Steps that need
# the real machine (swap, the firewall, the service, the tunnel's login) are
# only run on it, from the guide's checklist.
set -eu

step_swap() {
  # #region swap
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
  # #endregion swap
}

step_node() {
  # #region node
  NODE_VERSION=v24.22.3
  apt-get update
  apt-get install -y --no-install-recommends ca-certificates curl xz-utils
  cd /tmp
  curl -fsSLO "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-linux-x64.tar.xz"
  curl -fsSLO "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt"
  grep " node-$NODE_VERSION-linux-x64.tar.xz\$" SHASUMS256.txt | sha256sum -c -
  tar -xJf "node-$NODE_VERSION-linux-x64.tar.xz" -C /usr/local --strip-components=1 --no-same-owner
  node --version
  # #endregion node
}

step_release() {
  # #region release
  sha256sum --ignore-missing -c SHA256SUMS
  install -d -m 0755 "/opt/cms/releases/$VERSION"
  tar -xzf "coreleaf-$VERSION-linux-x64.tar.gz" -C "/opt/cms/releases/$VERSION" \
    --strip-components=1 --no-same-owner
  ln -sfn "releases/$VERSION" /opt/cms/current
  cat /opt/cms/current/VERSION
  # #endregion release
}

step_user() {
  # #region user
  useradd --system --home-dir /var/lib/cms --no-create-home --shell /usr/sbin/nologin cms
  install -d -m 0750 -o root -g cms /srv/cms
  # #endregion user
}

step_env() {
  # #region env
  install -m 0640 -o root -g cms /opt/cms/current/deploy/cms.env.example /srv/cms/.env
  secret() { node -e "console.log(require('node:crypto').randomBytes(32).toString('$1'))"; }
  sed -i "s|^CMS_AUTH_SECRET=.*|CMS_AUTH_SECRET=$(secret base64url)|" /srv/cms/.env
  sed -i "s|^CMS_ENCRYPTION_KEY=.*|CMS_ENCRYPTION_KEY=$(secret base64)|" /srv/cms/.env
  # #endregion env
}

step_config() {
  # #region config
  install -m 0640 -o root -g cms /opt/cms/current/deploy/cms.config.ts /srv/cms/cms.config.ts
  cd /srv/cms
  /opt/cms/current/bin/cms config check
  # #endregion config
}

step_unit() {
  # #region unit
  install -m 0644 /opt/cms/current/deploy/cms.service /etc/systemd/system/cms.service
  systemd-analyze verify /etc/systemd/system/cms.service
  # #endregion unit
}

step_start() {
  # #region start
  systemctl daemon-reload
  systemctl enable --now cms
  sleep 5
  curl -fsS http://127.0.0.1:3000/api/health
  # #endregion start
}

step_cloudflared() {
  # #region cloudflared
  mkdir -p --mode=0755 /usr/share/keyrings
  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg > /usr/share/keyrings/cloudflare-main.gpg
  echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" > /etc/apt/sources.list.d/cloudflared.list
  apt-get update
  apt-get install -y cloudflared
  # #endregion cloudflared
}

step_tunnel() {
  # #region tunnel
  cloudflared tunnel login
  cloudflared tunnel create cms
  cloudflared tunnel route dns cms "$CMS_HOSTNAME"
  install -d -m 0755 /etc/cloudflared
  install -m 0644 /opt/cms/current/deploy/cloudflared/config.yml /etc/cloudflared/config.yml
  # #endregion tunnel
}

step_tunnel_check() {
  # #region tunnel-check
  cloudflared tunnel --config /etc/cloudflared/config.yml ingress validate
  # #endregion tunnel-check
}

step_tunnel_start() {
  # #region tunnel-start
  cloudflared service install
  systemctl status cloudflared --no-pager
  # #endregion tunnel-start
}

step_firewall() {
  # #region firewall
  apt-get install -y ufw
  ufw default deny incoming
  ufw default allow outgoing
  ufw allow OpenSSH
  ufw --force enable
  # #endregion firewall
}

step_caddy() {
  # #region caddy
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https gnupg
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update
  apt-get install -y caddy
  # #endregion caddy
}

step_caddy_config() {
  # #region caddy-config
  ranges="$(curl -fsS https://www.cloudflare.com/ips-v4) $(curl -fsS https://www.cloudflare.com/ips-v6)"
  echo "trusted_proxies static $(echo $ranges)" > /etc/caddy/cloudflare-ranges
  install -m 0644 /opt/cms/current/deploy/Caddyfile /etc/caddy/Caddyfile
  caddy adapt --config /etc/caddy/Caddyfile > /dev/null
  # #endregion caddy-config
}

step_origin_firewall() {
  # #region origin-firewall
  apt-get install -y ufw
  ufw default deny incoming
  ufw default allow outgoing
  ufw allow OpenSSH
  for range in $(curl -fsS https://www.cloudflare.com/ips-v4) $(curl -fsS https://www.cloudflare.com/ips-v6); do
    ufw allow proto tcp from "$range" to any port 443
  done
  ufw --force enable
  # #endregion origin-firewall
}

step_update() {
  # #region update
  sha256sum --ignore-missing -c SHA256SUMS
  install -d -m 0755 "/opt/cms/releases/$VERSION"
  tar -xzf "coreleaf-$VERSION-linux-x64.tar.gz" -C "/opt/cms/releases/$VERSION" \
    --strip-components=1 --no-same-owner
  (cd /srv/cms && "/opt/cms/releases/$VERSION/bin/cms" config check)
  # The version in use now: the one to go back to.
  readlink /opt/cms/current
  ln -sfn "releases/$VERSION" /opt/cms/current
  # #endregion update
}

step_restart() {
  # #region restart
  systemctl restart cms
  sleep 5
  curl -fsS http://127.0.0.1:3000/api/health
  journalctl -u cms -n 30 --no-pager
  # #endregion restart
}

step_stop() {
  # #region stop
  systemctl stop cms
  # #endregion stop
}

step_rollback() {
  # #region rollback
  ln -sfn "releases/$PREVIOUS" /opt/cms/current
  # Only when the update migrated the database: its copy from before.
  if [ -n "${COPY:-}" ]; then
    install -d -m 0700 -o cms -g cms /var/lib/cms/after-update
    mv /var/lib/cms/cms.db* /var/lib/cms/after-update/
    install -m 0600 -o cms -g cms "/var/lib/cms/backups/$COPY" /var/lib/cms/cms.db
  fi
  # #endregion rollback
}

step_backup() {
  # #region backup
  install -d -m 0700 -o cms -g cms /var/lib/cms/backups
  cd /srv/cms
  runuser -u cms -- /opt/cms/current/bin/cms backup \
    "/var/lib/cms/backups/manual-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
  # #endregion backup
}

step_restore() {
  # #region restore
  cd /srv/cms
  runuser -u cms -- /opt/cms/current/bin/cms restore "$BACKUP"
  # #endregion restore
}

for step in "$@"; do
  "step_$(echo "$step" | tr - _)"
done
