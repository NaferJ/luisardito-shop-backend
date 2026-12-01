#!/usr/bin/env bash
# Daily Docker cleanup. Replaces the old cron that ran
# `docker system prune --volumes` at 03:00 — volume pruning is deliberately
# NOT done here: named volumes hold the database and Redis data.
set -Eeuo pipefail

docker image prune -af --filter until=168h
docker builder prune -af --filter until=168h
