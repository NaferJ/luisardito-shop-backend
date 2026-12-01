#!/usr/bin/env bash
# Refresh Cloudflare IP ranges used by ufw (80/443 allow rules) and nginx
# (realip module). Runs weekly via update-cloudflare-ranges.timer and once
# during provisioning. Fails without changing anything if the published
# lists look wrong.
set -Eeuo pipefail

readonly V4_URL="https://www.cloudflare.com/ips-v4"
readonly V6_URL="https://www.cloudflare.com/ips-v6"
readonly MIN_V4=10
readonly MIN_V6=5
readonly UFW_COMMENT="cloudflare"
readonly REALIP_CONF="/etc/nginx/conf.d/cloudflare-realip.conf"
readonly UFW_RULES_FILES=(/etc/ufw/user.rules /etc/ufw/user6.rules)

log() { printf '[cloudflare-ranges] %s\n' "$*"; }
die() { printf '[cloudflare-ranges] ERROR: %s\n' "$*" >&2; exit 1; }

[[ ${EUID} -eq 0 ]] || die "must run as root"
command -v python3 >/dev/null || die "python3 is required for CIDR validation"
command -v ufw >/dev/null || die "ufw is required"

tmpdir=$(mktemp -d)
trap 'rm -rf "$tmpdir"' EXIT

log "fetching Cloudflare ranges"
curl -fsSL --proto '=https' --tlsv1.2 --max-time 30 "$V4_URL" -o "$tmpdir/ips-v4" || die "failed to fetch $V4_URL"
curl -fsSL --proto '=https' --tlsv1.2 --max-time 30 "$V6_URL" -o "$tmpdir/ips-v6" || die "failed to fetch $V6_URL"

# Validate every line as a CIDR of the right family before touching anything.
python3 - "$tmpdir/ips-v4" 4 <<'PY' || die "invalid IPv4 range list"
import ipaddress, sys
nets = []
for line in open(sys.argv[1]):
    line = line.strip()
    if line:
        nets.append(ipaddress.ip_network(line, strict=False))
assert nets, "empty list"
assert all(n.version == 4 for n in nets), "non-IPv4 entry found"
PY
python3 - "$tmpdir/ips-v6" 6 <<'PY' || die "invalid IPv6 range list"
import ipaddress, sys
nets = []
for line in open(sys.argv[1]):
    line = line.strip()
    if line:
        nets.append(ipaddress.ip_network(line, strict=False))
assert nets, "empty list"
assert all(n.version == 6 for n in nets), "non-IPv6 entry found"
PY

v4_count=$(grep -c . "$tmpdir/ips-v4")
v6_count=$(grep -c . "$tmpdir/ips-v6")
if [[ $v4_count -lt $MIN_V4 || $v6_count -lt $MIN_V6 ]]; then
  die "refusing to apply suspicious range counts: $v4_count IPv4 / $v6_count IPv6 (need >= $MIN_V4 / >= $MIN_V6)"
fi
log "validated: $v4_count IPv4 ranges, $v6_count IPv6 ranges"

# CIDRs of existing managed ufw rules, read from ufw's own rule files so this
# works whether or not the firewall is currently active. The comment is stored
# hex-encoded in "### tuple ###" lines; only rules commented "cloudflare" are
# ours.
existing=$(
  python3 - "${UFW_RULES_FILES[@]}" <<'PY'
import re, sys
cidrs = set()
for path in sys.argv[1:]:
    try:
        lines = open(path).read().splitlines()
    except OSError:
        continue
    for line in lines:
        if not line.startswith("### tuple ###") or "comment=" not in line:
            continue
        m = re.search(r"comment=([0-9a-fA-F]+)", line)
        if not m:
            continue
        try:
            comment = bytes.fromhex(m.group(1)).decode()
        except ValueError:
            continue
        if comment.strip() != "cloudflare":
            continue
        for tok in line.split():
            if re.fullmatch(r"[0-9a-fA-F.:]+/[0-9]+", tok) and tok not in ("0.0.0.0/0", "::/0"):
                cidrs.add(tok)
                break
print("\n".join(sorted(cidrs)))
PY
)

# Cloudflare's ips-v4 has no trailing newline, so `cat f1 f2` would join the
# boundary lines into a garbage CIDR. awk reading both files keeps the last
# record of ips-v4 separate from the first record of ips-v6.
desired=$(awk 'NF' "$tmpdir/ips-v4" "$tmpdir/ips-v6" | tr -d '\r' | sort -u)

missing=$(comm -23 <(printf '%s\n' "$desired") <(printf '%s\n' "$existing" | sed '/^$/d'))
stale=$(comm -13 <(printf '%s\n' "$desired") <(printf '%s\n' "$existing" | sed '/^$/d'))

# Add missing rules first so there is no window without 80/443 coverage.
while IFS= read -r cidr; do
  [[ -n $cidr ]] || continue
  ufw allow proto tcp from "$cidr" to any port 80,443 comment "$UFW_COMMENT" >/dev/null
  log "ufw: added $cidr"
done <<< "$missing"

# Then remove ranges Cloudflare no longer publishes.
while IFS= read -r cidr; do
  [[ -n $cidr ]] || continue
  ufw --force delete allow proto tcp from "$cidr" to any port 80,443 >/dev/null
  log "ufw: removed stale $cidr"
done <<< "$stale"

# Render nginx realip config (Cloudflare is the only trusted proxy source).
realip_tmp=$(mktemp)
{
  awk 'NF { print "set_real_ip_from " $0 ";" }' "$tmpdir/ips-v4" "$tmpdir/ips-v6" | tr -d '\r'
  printf '%s\n' "real_ip_header CF-Connecting-IP;"
} > "$realip_tmp"

if [[ -f $REALIP_CONF ]] && cmp -s "$realip_tmp" "$REALIP_CONF"; then
  log "realip config unchanged"
else
  install -m 0644 "$realip_tmp" "$REALIP_CONF"
  log "realip config updated: $REALIP_CONF"
fi
rm -f "$realip_tmp"

# Reload nginx only when it is installed, its config is valid, and it is running.
if [[ -f /etc/nginx/nginx.conf ]] && command -v nginx >/dev/null 2>&1; then
  if nginx -t >/dev/null 2>&1; then
    if systemctl is-active --quiet nginx; then
      systemctl reload nginx
      log "nginx reloaded"
    else
      log "nginx not active; realip config will apply on next start"
    fi
  else
    die "nginx -t failed; cloudflare-realip.conf was written but nginx was not reloaded"
  fi
else
  log "nginx not installed/configured; skipping reload"
fi

log "done"
