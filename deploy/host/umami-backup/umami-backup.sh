#!/usr/bin/env bash
# pg_dump of the umami-db container, gzipped into the backup dir.
# Keeps the 4 newest dumps; older ones are deleted. Runs from
# umami-backup.timer as root.
set -Eeuo pipefail

BACKUP_DIR="${UMAMI_BACKUP_DIR:-/var/backups/umami}"
readonly BACKUP_DIR
KEEP=4

install -d -m 0700 -o root -g root "$BACKUP_DIR"

if ! docker inspect -f '{{.State.Running}}' umami-db 2>/dev/null | grep -qx true; then
  echo "umami-backup: umami-db container is not running" >&2
  exit 1
fi

tmp=$(mktemp "$BACKUP_DIR/.umami-XXXXXXXX")
trap 'rm -f "$tmp"' EXIT

docker exec umami-db pg_dump -U umami -d umami | gzip > "$tmp"

if [[ ! -s $tmp ]]; then
  echo "umami-backup: dump is empty" >&2
  exit 1
fi
gzip -t "$tmp" || { echo "umami-backup: gzip integrity check failed" >&2; exit 1; }

dest="$BACKUP_DIR/umami-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
mv "$tmp" "$dest"
chmod 600 "$dest"
trap - EXIT

# Retention: keep the newest $KEEP dumps, delete older ones. Names embed a
# UTC timestamp, so reverse name order is newest first.
printf '%s\n' "$BACKUP_DIR"/umami-*.sql.gz | sort -r | tail -n +$((KEEP + 1)) \
  | while IFS= read -r f; do rm -f "$f"; done
