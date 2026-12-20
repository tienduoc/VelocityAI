#!/usr/bin/env bash
# Runs ON YOUR SERVER, sent over SSH by .github/workflows/deploy.yml.
# See docs/self-host.md, section 10.
#
#   remote-deploy.sh <repo-dir> <commit-sha> <image> <run-migrations: true|false>
#
# Needs GHCR_USER and GHCR_TOKEN in the environment (the workflow sets them; the
# token is the workflow's own short-lived GITHUB_TOKEN, read-only for packages).
#
# What it does, in order:
#   1. Checks out <commit-sha> in <repo-dir>, so deploy/docker-compose.yml and
#      friends match the code being deployed. Fails if you edited tracked files there.
#   2. Pulls <image> from ghcr.io and tags it velocity-app:latest, the name
#      deploy/docker-compose.yml already uses, so your own `docker compose`
#      commands keep working.
#   3. Unless <run-migrations> is "false": ./backup.sh, then the migrate service.
#   4. `docker compose up -d --wait`: restarts what changed and waits until healthy.
#   5. Removes the previous velocity-app image (only that one), to save disk.
set -euo pipefail

main() {
  local repo_dir=$1 sha=$2 image=$3 run_migrations=${4:-true}
  : "${GHCR_USER:?GHCR_USER is not set}"
  : "${GHCR_TOKEN:?GHCR_TOKEN is not set}"

  cd "$repo_dir"
  echo "==> Checking out $sha in $repo_dir"
  git fetch --quiet origin "$sha"
  git checkout --quiet --detach "$sha"

  cd deploy
  if [ ! -f .env ]; then
    echo "deploy/.env is missing in $repo_dir. Create it first (docs/self-host.md, section 3)." >&2
    exit 1
  fi

  echo "==> Pulling $image"
  # A throwaway Docker config, so the login never touches ~/.docker/config.json.
  docker_config=$(mktemp -d)   # global on purpose: the EXIT trap runs after main returns
  trap 'rm -rf "$docker_config"' EXIT
  printf '%s' "$GHCR_TOKEN" | DOCKER_CONFIG="$docker_config" docker login "${image%%/*}" -u "$GHCR_USER" --password-stdin >/dev/null
  DOCKER_CONFIG="$docker_config" docker pull --quiet "$image"
  local old_image new_image
  old_image=$(docker image inspect --format '{{.Id}}' velocity-app:latest 2>/dev/null || true)
  new_image=$(docker image inspect --format '{{.Id}}' "$image")
  docker tag "$image" velocity-app:latest
  docker image rm "$image" >/dev/null

  echo "==> Starting Postgres and Redis"
  docker compose up -d --quiet-pull --wait postgres redis

  if [ "$run_migrations" = "false" ]; then
    echo "==> Skipping backup and migrations (DEPLOY_RUN_MIGRATIONS=false)"
  else
    echo "==> Backing up the databases"
    ./backup.sh
    echo "==> Running database migrations"
    docker compose run --rm -T migrate
  fi

  echo "==> Starting the new version"
  docker compose up -d --quiet-pull --wait --wait-timeout 300

  if [ -n "$old_image" ] && [ "$old_image" != "$new_image" ]; then
    echo "==> Removing the replaced image"
    docker image rm "$old_image" >/dev/null 2>&1 || echo "(old image still in use, kept)"
  fi

  docker compose ps
  echo "==> Deployed $sha"
}

# Everything runs inside main, and with stdin closed, so that no command can read
# the rest of this script when it arrives through `ssh ... bash -s`.
main "$@" </dev/null
