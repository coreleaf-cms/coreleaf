#!/bin/sh
# A site on Dokploy, from its own Dockerfile (apps/docs, "Deploy with Dokploy"):
# the commands to run on the Dokploy server, as root, one region each for the
# guide. Before them, set SERVICE to the application's "App Name" in Dokploy
# and VOLUME to the name of its volume at /data:
#   sh steps.sh network ranges
#   SERVICE=… sh steps.sh config-check backup
#   SERVICE=… VOLUME=… BACKUP=/root/site.tar.gz sh steps.sh image restore
set -eu

step_network() {
  # #region network
  docker network inspect dokploy-network --format '{{range .IPAM.Config}}{{.Subnet}} {{end}}'
  # #endregion network
}

step_ranges() {
  # #region ranges
  for range in $(curl -fsS https://www.cloudflare.com/ips-v4) $(curl -fsS https://www.cloudflare.com/ips-v6); do
    echo "$range"
  done
  # #endregion ranges
}

step_image() {
  # #region image
  IMAGE="$(docker service inspect "$SERVICE" --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}')"
  echo "$IMAGE"
  # #endregion image
}

step_config_check() {
  # #region config-check
  docker exec "$(docker ps --quiet --filter "label=com.docker.swarm.service.name=$SERVICE")" \
    node node_modules/coreleaf/bin/cms.js config check
  # #endregion config-check
}

step_backup() {
  # #region backup
  container="$(docker ps --quiet --filter "label=com.docker.swarm.service.name=$SERVICE")"
  file="manual-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
  docker exec "$container" node node_modules/coreleaf/bin/cms.js backup "/data/backups/$file"
  # A copy out of the volume, for scp: it holds personal data, keep it private.
  docker cp "$container:/data/backups/$file" "/root/$file"
  chmod 600 "/root/$file"
  # #endregion backup
}

step_restore() {
  # #region restore
  # The image runs as node (uid 1000): it must be able to read the backup.
  chown 1000:1000 "$BACKUP"
  # The application's own variables, CMS_ENCRYPTION_KEY with them, in a file
  # only root reads, removed when the command ends.
  env_file="$(mktemp)"
  trap 'rm -f "$env_file"' EXIT
  docker service inspect "$SERVICE" \
    --format '{{range .Spec.TaskTemplate.ContainerSpec.Env}}{{println .}}{{end}}' > "$env_file"
  docker run --rm --env-file "$env_file" \
    --volume "$VOLUME:/data" --volume "$BACKUP:/backup.tar.gz:ro" \
    "$IMAGE" node node_modules/coreleaf/bin/cms.js restore /backup.tar.gz
  # #endregion restore
}

step_rollback() {
  # #region rollback
  # Only when the update migrated the database: its copy from before, in /data/backups.
  docker run --rm --volume "$VOLUME:/data" --entrypoint sh "$IMAGE" -c '
    mkdir -p /data/after-update &&
    mv /data/cms.db* /data/after-update/ &&
    cp "/data/backups/$1" /data/cms.db' sh "$COPY"
  # #endregion rollback
}

for step in "$@"; do
  "step_$(echo "$step" | tr - _)"
done
