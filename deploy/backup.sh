#!/bin/sh
# Back up Velocity's Postgres databases into deploy/backups/.
# Run from anywhere:  ./deploy/backup.sh   (or from cron, once a day)
# Copy the files to another machine too: a backup on the same disk is not enough.
set -eu
cd "$(dirname "$0")"
mkdir -p backups
stamp=$(date +%F-%H%M)
for db in velocity inngest; do
  docker compose exec -T postgres pg_dump -U velocity -Fc "$db" > "backups/$db-$stamp.dump"
  echo "wrote backups/$db-$stamp.dump"
done
