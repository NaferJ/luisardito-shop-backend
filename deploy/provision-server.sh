#!/usr/bin/env bash
#
# provision-server.sh — idempotent provisioning for the Luisardito production
# VPS (fresh Ubuntu 24.04). Run as root:
#
#   sudo ./deploy/provision-server.sh --authorized-keys ~/.ssh/authorized_keys
#
# Every stage applies its configuration and then verifies it, printing
# "[stage] <name> OK". The script is safe to re-run: converged stages change
# nothing. See deploy/README.md for the operator runbook.
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$SCRIPT_DIR"
readonly SCRIPT_DIR DEPLOY_DIR
readonly HOST_DIR="$DEPLOY_DIR/host"
readonly NGINX_DIR="$DEPLOY_DIR/nginx"
readonly PLATFORM_DIR="$DEPLOY_DIR/platform"

ADMIN_USER="naferj"
BOOTSTRAP_USER="ubuntu"
AUTHORIZED_KEYS_FILE=""
LOCK_BOOTSTRAP_USER=""

log()     { printf '[provision] %s\n' "$*"; }
die()     { printf '[provision] ERROR: %s\n' "$*" >&2; exit 1; }
stage_ok(){ printf '[stage] %s OK\n' "$1"; }

usage() {
  cat <<'EOF'
Usage: provision-server.sh [options]

Options:
  --admin-user NAME          Admin account to create (default: naferj)
  --bootstrap-user NAME      Bootstrap SSH user kept in sshd AllowUsers so the
                             operator session survives provisioning
                             (default: ubuntu)
  --authorized-keys FILE     File containing >=1 SSH public key installed for
                             the admin user. Required on first run unless the
                             admin user already has authorized_keys.
  --lock-bootstrap-user NAME Run only the bootstrap-lock stage: removes NAME's
                             authorized_keys and locks the account password.
                             Refuses if NAME equals the admin user or the admin
                             user has no authorized_keys.
  -h, --help                 Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --admin-user)          ADMIN_USER="${2:?--admin-user requires a value}"; shift 2 ;;
    --admin-user=*)        ADMIN_USER="${1#*=}"; shift ;;
    --bootstrap-user)      BOOTSTRAP_USER="${2:?--bootstrap-user requires a value}"; shift 2 ;;
    --bootstrap-user=*)    BOOTSTRAP_USER="${1#*=}"; shift ;;
    --authorized-keys)     AUTHORIZED_KEYS_FILE="${2:?--authorized-keys requires a value}"; shift 2 ;;
    --authorized-keys=*)   AUTHORIZED_KEYS_FILE="${1#*=}"; shift ;;
    --lock-bootstrap-user) LOCK_BOOTSTRAP_USER="${2:?--lock-bootstrap-user requires a value}"; shift 2 ;;
    --lock-bootstrap-user=*) LOCK_BOOTSTRAP_USER="${1#*=}"; shift ;;
    -h|--help)             usage; exit 0 ;;
    *)                     usage >&2; die "unknown argument: $1" ;;
  esac
done

for u in "$ADMIN_USER" "$BOOTSTRAP_USER" "$LOCK_BOOTSTRAP_USER"; do
  [[ -z $u || $u =~ ^[a-z_][a-z0-9_-]*$ ]] || die "invalid user name: $u"
done

[[ ${EUID} -eq 0 ]] || die "must run as root (e.g. sudo $0 ...)"

# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------

# sync_file SRC DST MODE OWNER — copy SRC to DST only when content differs.
# Returns 0 when the file was (re)written, 1 when already identical; dies on
# install failure so callers can use `|| true` safely for the unchanged case.
sync_file() {
  local src=$1 dst=$2 mode=$3 owner=$4
  if [[ -f $dst ]] && cmp -s "$src" "$dst"; then
    return 1
  fi
  install -D -m "$mode" -o "${owner%%:*}" -g "${owner##*:}" "$src" "$dst" \
    || die "failed to install $dst"
  return 0
}

user_home() { local name=$1; getent passwd "$name" | cut -d: -f6; }

# ---------------------------------------------------------------------------
# lock-bootstrap stage (standalone mode)
# ---------------------------------------------------------------------------

stage_lock_bootstrap() {
  log "stage lock-bootstrap: $LOCK_BOOTSTRAP_USER"
  [[ $LOCK_BOOTSTRAP_USER != "$ADMIN_USER" ]] \
    || die "refusing to lock $LOCK_BOOTSTRAP_USER: it is the admin user"

  id "$ADMIN_USER" >/dev/null 2>&1 || die "admin user $ADMIN_USER does not exist"
  local admin_home
  admin_home=$(user_home "$ADMIN_USER")
  [[ -n $admin_home && -s "$admin_home/.ssh/authorized_keys" ]] \
    || die "refusing to lock $LOCK_BOOTSTRAP_USER: admin user $ADMIN_USER has no authorized_keys — verify admin SSH access first"

  id "$LOCK_BOOTSTRAP_USER" >/dev/null 2>&1 || die "bootstrap user $LOCK_BOOTSTRAP_USER does not exist"
  local bhome
  bhome=$(user_home "$LOCK_BOOTSTRAP_USER")
  [[ -n $bhome ]] || die "cannot resolve home for $LOCK_BOOTSTRAP_USER"

  rm -f "$bhome/.ssh/authorized_keys"
  passwd -l "$LOCK_BOOTSTRAP_USER" >/dev/null

  [[ ! -e "$bhome/.ssh/authorized_keys" ]] || die "authorized_keys still present for $LOCK_BOOTSTRAP_USER"
  [[ $(passwd -S "$LOCK_BOOTSTRAP_USER" | awk '{print $2}') == "L" ]] \
    || die "password for $LOCK_BOOTSTRAP_USER is not locked"
  stage_ok lock-bootstrap
}

# ---------------------------------------------------------------------------
# stage 1 — base system
# ---------------------------------------------------------------------------

stage_base() {
  log "stage base: timezone, packages, unattended upgrades"
  timedatectl set-timezone UTC

  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get -y \
    -o Dpkg::Options::=--force-confdef \
    -o Dpkg::Options::=--force-confold \
    full-upgrade
  apt-get -y install \
    unattended-upgrades fail2ban ufw nginx \
    curl ca-certificates gnupg git jq python3 python3-systemd openssl

  sync_file "$HOST_DIR/apt/52unattended-upgrades-local" \
            /etc/apt/apt.conf.d/52unattended-upgrades-local 0644 root:root || true
  sync_file "$HOST_DIR/apt/20auto-upgrades" \
            /etc/apt/apt.conf.d/20auto-upgrades 0644 root:root || true

  # /usr/share/zoneinfo/UTC is itself a symlink to Etc/UTC; which of the two
  # the localtime link resolves to depends on how timedated was running when
  # the timezone was set. Both are the same effective timezone.
  case $(timedatectl show -p Timezone --value) in
    UTC|Etc/UTC) ;;
    *) die "timezone is not UTC" ;;
  esac
  grep -q 'Automatic-Reboot "true"' /etc/apt/apt.conf.d/52unattended-upgrades-local \
    || die "unattended-upgrades local config missing reboot setting"
  apt-config dump | grep 'APT::Periodic::Unattended-Upgrade "1"' >/dev/null \
    || die "APT::Periodic::Unattended-Upgrade is not enabled"
  unattended-upgrade --dry-run >/dev/null 2>&1 \
    || die "unattended-upgrade --dry-run failed"
  stage_ok base
}

# ---------------------------------------------------------------------------
# stage 2 — admin user
# ---------------------------------------------------------------------------

validate_authorized_keys() {
  local f=$1
  [[ -f $f ]] || die "--authorized-keys file not found: $f"
  [[ -s $f ]] || die "--authorized-keys file is empty: $f"
  grep -qE '^(ssh-|ecdsa-|sk-)' "$f" \
    || die "--authorized-keys file contains no SSH public key lines: $f"
  ssh-keygen -lf "$f" >/dev/null 2>&1 \
    || die "--authorized-keys file failed ssh-keygen validation: $f"
}

stage_admin_user() {
  log "stage admin-user: $ADMIN_USER"

  if ! id "$ADMIN_USER" >/dev/null 2>&1; then
    adduser --disabled-password --gecos "" --shell /bin/bash "$ADMIN_USER"
  fi
  getent group docker >/dev/null || groupadd docker
  usermod -aG sudo,docker "$ADMIN_USER"

  local home
  home=$(user_home "$ADMIN_USER")
  [[ -n $home ]] || die "cannot resolve home for $ADMIN_USER"
  install -d -m 0700 -o "$ADMIN_USER" -g "$ADMIN_USER" "$home/.ssh"

  if [[ -n $AUTHORIZED_KEYS_FILE ]]; then
    validate_authorized_keys "$AUTHORIZED_KEYS_FILE"
    install -m 0600 -o "$ADMIN_USER" -g "$ADMIN_USER" \
      "$AUTHORIZED_KEYS_FILE" "$home/.ssh/authorized_keys"
  else
    [[ -s "$home/.ssh/authorized_keys" ]] \
      || die "admin user $ADMIN_USER has no authorized_keys and --authorized-keys was not given"
  fi

  local sudoers="/etc/sudoers.d/90-$ADMIN_USER" tmp
  tmp=$(mktemp)
  printf '%s ALL=(ALL) NOPASSWD:ALL\n' "$ADMIN_USER" > "$tmp"
  visudo -cf "$tmp" >/dev/null || { rm -f "$tmp"; die "generated sudoers entry failed visudo -c"; }
  install -m 0440 -o root -g root "$tmp" "$sudoers"
  rm -f "$tmp"

  id "$ADMIN_USER" | grep -w sudo >/dev/null  || die "$ADMIN_USER is not in group sudo"
  id "$ADMIN_USER" | grep -w docker >/dev/null || die "$ADMIN_USER is not in group docker"
  [[ $(stat -c %a "$home/.ssh") == "700" ]] || die "$home/.ssh has wrong mode"
  [[ $(stat -c %a "$home/.ssh/authorized_keys") == "600" ]] || die "authorized_keys has wrong mode"
  visudo -cf "$sudoers" >/dev/null || die "sudoers entry failed validation"
  stage_ok admin-user
}

# ---------------------------------------------------------------------------
# stage 3 — sshd hardening
# ---------------------------------------------------------------------------

stage_sshd() {
  log "stage sshd: hardening drop-in"

  local allow_users rendered
  allow_users=$(printf '%s\n%s\n' "$ADMIN_USER" "$BOOTSTRAP_USER" | sort -u | paste -sd' ' -)
  rendered=$(mktemp)
  sed -e "s|@ALLOW_USERS@|$allow_users|g" \
      "$HOST_DIR/sshd/00-hardening.conf" > "$rendered"
  install -m 0644 -o root -g root "$rendered" /etc/ssh/sshd_config.d/00-hardening.conf
  rm -f "$rendered"

  sshd -t || die "sshd -t failed after installing hardening config"

  # Ubuntu 24.04 socket-activates sshd (ssh.socket -> ssh.service). When the
  # service is running, reload it; otherwise each new connection spawns an
  # sshd that reads the config fresh, so nothing further is required.
  if systemctl is-active --quiet ssh.service; then
    systemctl reload ssh.service
  else
    log "ssh.service not active (socket-activated); new connections pick up the new config"
  fi

  # Verify the effective configuration, not just the file.
  local want key got
  while read -r key want; do
    got=$(sshd -T 2>/dev/null | awk -v k="$key" '$1 == k { $1 = ""; sub(/^ /, ""); print }')
    [[ $got == "$want" ]] || die "sshd -T: $key is '$got', expected '$want'"
  done <<'EOF'
passwordauthentication no
kbdinteractiveauthentication no
permitrootlogin no
pubkeyauthentication yes
authenticationmethods publickey
maxauthtries 3
logingracetime 30
x11forwarding no
allowagentforwarding no
allowtcpforwarding local
EOF

  # sshd -T prints one "allowusers <user>" line per user (and may comma-join
  # them on other versions) — collect every entry, split on commas, sort.
  local au_users expected
  au_users=$(sshd -T 2>/dev/null | awk '$1 == "allowusers" { print $2 }' \
    | tr ',' '\n' | sed '/^$/d' | sort -u)
  [[ -n $au_users ]] || die "sshd -T shows no allowusers directive"
  expected=$(printf '%s\n%s\n' "$ADMIN_USER" "$BOOTSTRAP_USER" | sort -u)
  [[ $au_users == "$expected" ]] \
    || die "sshd allowusers mismatch: got '$(echo "$au_users" | tr '\n' ' ')'"

  stage_ok sshd
}

# ---------------------------------------------------------------------------
# stage 4 — fail2ban
# ---------------------------------------------------------------------------

stage_fail2ban() {
  log "stage fail2ban: sshd jail"
  install -m 0644 -o root -g root \
    "$HOST_DIR/fail2ban/sshd.local" /etc/fail2ban/jail.d/sshd.local
  systemctl enable --now fail2ban

  for _ in $(seq 1 20); do
    fail2ban-client status sshd >/dev/null 2>&1 && break
    sleep 1
  done
  fail2ban-client status sshd >/dev/null 2>&1 \
    || die "fail2ban sshd jail did not come up"
  stage_ok fail2ban
}

# ---------------------------------------------------------------------------
# stage 5 — journald cap
# ---------------------------------------------------------------------------

stage_journald() {
  log "stage journald: 500M cap"
  install -d -m 0755 /etc/systemd/journald.conf.d
  local tmp; tmp=$(mktemp)
  printf '[Journal]\nSystemMaxUse=500M\n' > "$tmp"
  if sync_file "$tmp" /etc/systemd/journald.conf.d/00-cap.conf 0644 root:root; then
    systemctl restart systemd-journald
  fi
  rm -f "$tmp"

  grep -q 'SystemMaxUse=500M' /etc/systemd/journald.conf.d/00-cap.conf \
    || die "journald cap config missing"
  systemctl is-active --quiet systemd-journald || die "systemd-journald is not active"
  stage_ok journald
}

# ---------------------------------------------------------------------------
# stage 6 — swap + swappiness
# ---------------------------------------------------------------------------

stage_swap() {
  log "stage swap: 2G /swapfile, swappiness=10"

  if ! swapon --show=NAME --noheadings | grep -x '/swapfile' >/dev/null; then
    if [[ ! -f /swapfile ]]; then
      fallocate -l 2G /swapfile 2>/dev/null \
        || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
    fi
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
    swapon /swapfile
  fi
  grep -qE '^/swapfile[[:space:]]' /etc/fstab \
    || echo '/swapfile none swap sw 0 0' >> /etc/fstab

  local tmp; tmp=$(mktemp)
  printf 'vm.swappiness=10\n' > "$tmp"
  sync_file "$tmp" /etc/sysctl.d/99-platform.conf 0644 root:root || true
  rm -f "$tmp"
  sysctl -w vm.swappiness=10 >/dev/null

  swapon --show=NAME --noheadings | grep -x '/swapfile' >/dev/null || die "/swapfile is not active"
  grep -qE '^/swapfile[[:space:]]' /etc/fstab || die "/swapfile missing from fstab"
  [[ $(sysctl -n vm.swappiness) == "10" ]] || die "vm.swappiness is not 10"
  stage_ok swap
}

# ---------------------------------------------------------------------------
# stage 7 — docker CE
# ---------------------------------------------------------------------------

stage_docker() {
  log "stage docker: official repo + daemon.json"

  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL --proto '=https' --tlsv1.2 https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod 0644 /etc/apt/keyrings/docker.asc

  local arch codename
  arch=$(dpkg --print-architecture)
  codename=$(sed -n 's/^VERSION_CODENAME=//p' /etc/os-release | head -n1)
  [[ -n $codename ]] || die "cannot determine Ubuntu codename from /etc/os-release"
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu %s stable\n' \
    "$arch" "$codename" > /etc/apt/sources.list.d/docker.list

  # Write daemon.json before installing so a first boot picks it up; on later
  # runs a change triggers a daemon restart (live-restore keeps containers up).
  local daemon_changed=0
  if sync_file "$HOST_DIR/docker/daemon.json" /etc/docker/daemon.json 0644 root:root; then
    daemon_changed=1
  fi

  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get -y install \
    docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

  systemctl enable docker >/dev/null
  if [[ $daemon_changed -eq 1 ]] || ! docker info >/dev/null 2>&1; then
    systemctl restart docker
  fi
  for _ in $(seq 1 30); do
    docker info >/dev/null 2>&1 && break
    sleep 1
  done
  docker info >/dev/null 2>&1 || die "docker daemon is not responding"

  docker info 2>/dev/null | grep 'Logging Driver: json-file' >/dev/null \
    || die "docker log driver is not json-file"
  docker info 2>/dev/null | grep -iE 'Live Restore Enabled: +true' >/dev/null \
    || die "docker live-restore is not enabled"
  jq -e '."log-opts"["max-size"] == "10m" and ."log-opts"["max-file"] == "3" and ."live-restore" == true' \
    /etc/docker/daemon.json >/dev/null || die "daemon.json content unexpected"
  stage_ok docker
}

# ---------------------------------------------------------------------------
# stage 8 — firewall (ufw + DOCKER-USER + Cloudflare ranges)
# ---------------------------------------------------------------------------

# render_docker_user_block FILE IFACE — replace the managed DOCKER-USER block
# between markers in FILE (an /etc/ufw/after{,6}.rules iptables-restore file)
# with rules for IFACE. Returns 0 when the file changed.
render_docker_user_block() {
  local file=$1 iface=$2 tmp base
  [[ -f $file ]] || install -m 0644 -o root -g root /dev/null "$file"
  tmp=$(mktemp); base=$(mktemp)
  sed '/# BEGIN luisardito DOCKER-USER/,/# END luisardito DOCKER-USER/d' "$file" > "$base"
  {
    cat "$base"
    printf '%s\n' '' \
      '# BEGIN luisardito DOCKER-USER' \
      '*filter' \
      ':DOCKER-USER - [0:0]' \
      '-A DOCKER-USER -m conntrack --ctstate RELATED,ESTABLISHED -j RETURN' \
      "-A DOCKER-USER -i $iface -m conntrack --ctstate NEW -j DROP" \
      '-A DOCKER-USER -j RETURN' \
      'COMMIT' \
      '# END luisardito DOCKER-USER'
  } > "$tmp"
  if cmp -s "$tmp" "$file"; then
    rm -f "$tmp" "$base"
    return 1
  fi
  install -m 0644 -o root -g root "$tmp" "$file"
  rm -f "$tmp" "$base"
  return 0
}

stage_firewall() {
  log "stage firewall: ufw, DOCKER-USER, Cloudflare ranges"

  ufw default deny incoming
  ufw default allow outgoing
  # Plain allow, not limit: CI opens several SSH sessions in quick succession
  # and fail2ban covers brute force.
  ufw allow 22/tcp >/dev/null

  # External interface from the default route (v4 and v6 separately).
  local ext_if4 ext_if6
  ext_if4=$(ip -4 route show default | awk '{for(i=1;i<=NF;i++) if($i=="dev" && !p) p=$(i+1)} END{if(p) print p}')
  [[ -n $ext_if4 ]] || die "no IPv4 default route found"
  ext_if6=$(ip -6 route show default | awk '{for(i=1;i<=NF;i++) if($i=="dev" && !p) p=$(i+1)} END{if(p) print p}')
  ext_if6=${ext_if6:-$ext_if4}
  log "external interfaces: v4=$ext_if4 v6=$ext_if6"

  # Managed DOCKER-USER blocks must be in place before ufw first loads its
  # ruleset; rendered before enable so the initial activation includes them.
  local du4_changed=0 du6_changed=0
  if render_docker_user_block /etc/ufw/after.rules "$ext_if4"; then du4_changed=1; fi
  if render_docker_user_block /etc/ufw/after6.rules "$ext_if6"; then du6_changed=1; fi

  # Docker must start after ufw at boot: ufw's iptables-restore rebuilds the
  # filter table and would wipe Docker's chains otherwise.
  install -d -m 0755 /etc/systemd/system/docker.service.d
  sync_file "$HOST_DIR/systemd/docker-after-ufw.conf" \
            /etc/systemd/system/docker.service.d/after-ufw.conf 0644 root:root || true
  systemctl daemon-reload

  # Cloudflare range refresh: script + weekly timer, then one immediate run.
  install -m 0755 -o root -g root \
    "$HOST_DIR/firewall/update-cloudflare-ranges.sh" /usr/local/sbin/update-cloudflare-ranges
  install -m 0644 -o root -g root \
    "$HOST_DIR/firewall/update-cloudflare-ranges.service" /etc/systemd/system/update-cloudflare-ranges.service
  install -m 0644 -o root -g root \
    "$HOST_DIR/firewall/update-cloudflare-ranges.timer" /etc/systemd/system/update-cloudflare-ranges.timer
  systemctl daemon-reload
  systemctl enable --now update-cloudflare-ranges.timer

  local ufw_was_active=0
  if ufw status | grep '^Status: active' >/dev/null; then
    ufw_was_active=1
  fi
  if [[ $ufw_was_active -eq 0 ]]; then
    ufw --force enable
  elif [[ $du4_changed -eq 1 || $du6_changed -eq 1 ]]; then
    # after.rules content changed on an already-active firewall: reload so the
    # kernel ruleset picks it up, then restart docker to re-assert the chains
    # ufw's restore flushed (live-restore keeps containers running).
    ufw reload
    systemctl restart docker
  fi

  /usr/local/sbin/update-cloudflare-ranges

  ufw status | grep '^Status: active' >/dev/null || die "ufw is not active"
  ufw status | grep '22/tcp' >/dev/null || die "ufw ssh rule missing"
  iptables -S DOCKER-USER 2>/dev/null | grep -F -- "-i $ext_if4" | grep 'NEW -j DROP' >/dev/null \
    || die "DOCKER-USER IPv4 drop rule missing"
  ip6tables -S DOCKER-USER 2>/dev/null | grep -F -- "-i $ext_if6" | grep 'NEW -j DROP' >/dev/null \
    || die "DOCKER-USER IPv6 drop rule missing"
  stage_ok firewall
}

# ---------------------------------------------------------------------------
# stage 9 — platform skeleton
# ---------------------------------------------------------------------------

stage_platform() {
  log "stage platform: ~/platform, ~/apps, ingress-net, repo clone"
  local home
  home=$(user_home "$ADMIN_USER")
  [[ -n $home ]] || die "cannot resolve home for $ADMIN_USER"

  install -d -m 0755 -o "$ADMIN_USER" -g "$ADMIN_USER" "$home/platform" "$home/apps"

  docker network inspect ingress-net >/dev/null 2>&1 \
    || docker network create ingress-net >/dev/null

  local appdir="$home/apps/luisardito-shop-backend"
  if [[ -d $appdir/.git ]]; then
    log "backend repo already present at $appdir"
  elif [[ -d $appdir && -n $(ls -A "$appdir" 2>/dev/null) ]]; then
    die "$appdir exists but is not a git checkout — resolve manually"
  else
    runuser -u "$ADMIN_USER" -- git clone \
      https://github.com/NaferJ/luisardito-shop-backend.git "$appdir"
  fi

  # The API container runs as the image's node user (uid/gid 1000) and bind
  # mounts these directories, so they must be owned by 1000:1000 on the host.
  install -d -m 0700 -o 1000 -g 1000 "$appdir/tokens" "$appdir/backups"

  install -d -m 0755 -o "$ADMIN_USER" -g "$ADMIN_USER" "$home/apps/luisardito-frontend"
  stage_ok platform
}

# ---------------------------------------------------------------------------
# stage 10 — nginx
# ---------------------------------------------------------------------------

stage_nginx() {
  log "stage nginx: base config, TLS params, sites"

  install -m 0644 -o root -g root "$NGINX_DIR/nginx.conf" /etc/nginx/nginx.conf
  install -m 0644 -o root -g root "$NGINX_DIR/conf.d/tls.conf" /etc/nginx/conf.d/tls.conf

  # The catch-all vhost needs no certificate (ssl_reject_handshake) and is
  # always installed; the site configs require the Cloudflare Origin cert.
  install -m 0644 -o root -g root "$NGINX_DIR/sites/00-default.conf" \
    /etc/nginx/sites-available/00-default.conf
  ln -sfn /etc/nginx/sites-available/00-default.conf /etc/nginx/sites-enabled/00-default.conf
  rm -f /etc/nginx/sites-enabled/default

  local cert=/etc/ssl/cloudflare/origin.pem key=/etc/ssl/cloudflare/origin.key
  if [[ -f $cert && -f $key ]]; then
    local kmode kowner
    kmode=$(stat -c %a "$key"); kowner=$(stat -c %U "$key")
    [[ $kmode == "600" && $kowner == "root" ]] \
      || die "$key must be mode 600 owned by root:root (got $kmode $kowner)"
    local s name
    for s in "$NGINX_DIR"/sites/luisardito.com.conf "$NGINX_DIR"/sites/api.luisardito.com.conf; do
      name=$(basename "$s")
      install -m 0644 -o root -g root "$s" "/etc/nginx/sites-available/$name"
      ln -sfn "/etc/nginx/sites-available/$name" "/etc/nginx/sites-enabled/$name"
    done
    log "site configs enabled (origin certificate present)"
  else
    log "WARNING: Cloudflare origin certificate not found — site configs NOT enabled"
    log "         install $cert and $key (key mode 600, owner root:root), then re-run this script"
  fi

  # naferj.com vhosts use a separate Origin CA certificate for that zone.
  local ncert=/etc/ssl/cloudflare/naferj.com/origin.pem
  local nkey=/etc/ssl/cloudflare/naferj.com/origin.key
  if [[ -f $ncert && -f $nkey ]]; then
    local nkmode nkowner
    nkmode=$(stat -c %a "$nkey"); nkowner=$(stat -c %U "$nkey")
    [[ $nkmode == "600" && $nkowner == "root" ]] \
      || die "$nkey must be mode 600 owned by root:root (got $nkmode $nkowner)"
    local s name
    for s in "$NGINX_DIR"/sites/naferj.com.conf "$NGINX_DIR"/sites/stats.naferj.com.conf; do
      name=$(basename "$s")
      install -m 0644 -o root -g root "$s" "/etc/nginx/sites-available/$name"
      ln -sfn "/etc/nginx/sites-available/$name" "/etc/nginx/sites-enabled/$name"
    done
    log "naferj.com site configs enabled (origin certificate present)"
  else
    log "WARNING: naferj.com Cloudflare origin certificate not found — site configs NOT enabled"
    log "         install $ncert and $nkey (key mode 600, owner root:root), then re-run this script"
  fi

  systemctl enable nginx >/dev/null
  nginx -t || die "nginx -t failed"
  if systemctl is-active --quiet nginx; then
    systemctl reload nginx
  else
    systemctl restart nginx
  fi
  systemctl is-active --quiet nginx || die "nginx is not active"
  stage_ok nginx
}

# ---------------------------------------------------------------------------
# stage 11 — docker cleanup timer
# ---------------------------------------------------------------------------

stage_docker_cleanup() {
  log "stage docker-cleanup: daily image/buildcache prune"
  install -m 0755 -o root -g root "$HOST_DIR/cleanup/docker-cleanup.sh" /usr/local/sbin/docker-cleanup
  install -m 0644 -o root -g root "$HOST_DIR/cleanup/docker-cleanup.service" /etc/systemd/system/docker-cleanup.service
  install -m 0644 -o root -g root "$HOST_DIR/cleanup/docker-cleanup.timer" /etc/systemd/system/docker-cleanup.timer
  systemctl daemon-reload
  systemctl enable --now docker-cleanup.timer

  systemctl is-enabled --quiet docker-cleanup.timer || die "docker-cleanup.timer not enabled"
  systemctl is-active --quiet docker-cleanup.timer || die "docker-cleanup.timer is not active"
  stage_ok docker-cleanup
}

# ---------------------------------------------------------------------------
# stage 12 — beszel (loopback-only)
# ---------------------------------------------------------------------------

stage_beszel() {
  log "stage beszel: hub + agent skeleton"
  local home bdir
  home=$(user_home "$ADMIN_USER")
  bdir="$home/platform/beszel"

  install -d -m 0755 -o "$ADMIN_USER" -g "$ADMIN_USER" "$bdir"
  install -m 0644 -o "$ADMIN_USER" -g "$ADMIN_USER" \
    "$PLATFORM_DIR/beszel/compose.yml" "$bdir/compose.yml"
  if [[ ! -f $bdir/.env ]]; then
    install -m 0600 -o "$ADMIN_USER" -g "$ADMIN_USER" \
      "$PLATFORM_DIR/beszel/.env.example" "$bdir/.env"
    log "created $bdir/.env from .env.example"
  fi
  install -m 0644 -o "$ADMIN_USER" -g "$ADMIN_USER" \
    "$PLATFORM_DIR/beszel/.env.example" "$bdir/.env.example"

  # Socket mode needs KEY (public key shown when adding the system) and TOKEN
  # (agent -> hub auth, from the hub's /settings/tokens). HUB_URL and LISTEN
  # are fixed in compose.yml. Values may contain spaces ("ssh-ed25519 AAAA..."),
  # so check for a non-empty value, not a token.
  local has_creds=missing
  if [[ -f $bdir/.env ]] \
    && grep -qE '^KEY=\S' "$bdir/.env" \
    && grep -qE '^TOKEN=\S' "$bdir/.env"; then
    has_creds=present
  fi

  if [[ $has_creds == missing ]]; then
    runuser -u "$ADMIN_USER" -- sh -c 'cd "$1" && exec docker compose up -d beszel' _ "$bdir"
    log "WARNING: beszel agent not started — $bdir/.env needs KEY= and TOKEN="
    log "         1. Open http://localhost:8090 (SSH tunnel), create a token under Settings"
    log "         2. Add the system with Host / IP: /beszel_socket/beszel.sock"
    log "         3. Copy the public key shown into KEY= and the token into TOKEN= in $bdir/.env"
    log "         4. Run: docker compose --project-directory $bdir up -d"
  else
    runuser -u "$ADMIN_USER" -- sh -c 'cd "$1" && exec docker compose up -d' _ "$bdir"
    log "beszel hub+agent started"
  fi
  stage_ok beszel
}

# ---------------------------------------------------------------------------
# stage 13 — umami analytics (loopback-only)
# ---------------------------------------------------------------------------

stage_umami() {
  log "stage umami: analytics + postgres"
  local home udir
  home=$(user_home "$ADMIN_USER")
  udir="$home/platform/umami"

  install -d -m 0755 -o "$ADMIN_USER" -g "$ADMIN_USER" "$udir"
  install -m 0644 -o "$ADMIN_USER" -g "$ADMIN_USER" \
    "$PLATFORM_DIR/umami/compose.yml" "$udir/compose.yml"
  install -m 0644 -o "$ADMIN_USER" -g "$ADMIN_USER" \
    "$PLATFORM_DIR/umami/.env.example" "$udir/.env.example"
  if [[ ! -f $udir/.env ]]; then
    # Hex secrets are URL-safe, which matters because POSTGRES_PASSWORD is
    # embedded in DATABASE_URL. Values are never printed.
    local app_secret pg_pass
    app_secret=$(openssl rand -hex 32)
    pg_pass=$(openssl rand -hex 24)
    install -m 0600 -o "$ADMIN_USER" -g "$ADMIN_USER" /dev/null "$udir/.env"
    printf 'APP_SECRET=%s\nPOSTGRES_PASSWORD=%s\n' "$app_secret" "$pg_pass" >> "$udir/.env"
    log "created $udir/.env with generated secrets — back it up to the password manager"
    log "on first login at https://stats.naferj.com change the default Umami admin password (admin/umami)"
  fi

  if ! grep -qE '^APP_SECRET=\S' "$udir/.env" \
    || ! grep -qE '^POSTGRES_PASSWORD=\S' "$udir/.env"; then
    die "$udir/.env must define non-empty APP_SECRET and POSTGRES_PASSWORD"
  fi

  runuser -u "$ADMIN_USER" -- sh -c 'cd "$1" && exec docker compose up -d' _ "$udir"

  install -m 0755 -o root -g root \
    "$HOST_DIR/umami-backup/umami-backup.sh" /usr/local/sbin/umami-backup
  install -m 0644 -o root -g root \
    "$HOST_DIR/umami-backup/umami-backup.service" /etc/systemd/system/umami-backup.service
  install -m 0644 -o root -g root \
    "$HOST_DIR/umami-backup/umami-backup.timer" /etc/systemd/system/umami-backup.timer
  systemctl daemon-reload
  systemctl enable --now umami-backup.timer

  # First boot runs DB migrations; wait for the heartbeat endpoint.
  local deadline=$(( $(date +%s) + 180 ))
  until curl -fsS http://127.0.0.1:3011/api/heartbeat >/dev/null 2>&1; do
    [[ $(date +%s) -lt $deadline ]] \
      || die "umami /api/heartbeat did not respond within 180s"
    sleep 3
  done

  docker ps --format '{{.Names}}' | grep -x umami >/dev/null \
    || die "umami container is not running"
  docker ps --format '{{.Names}}' | grep -x umami-db >/dev/null \
    || die "umami-db container is not running"
  systemctl is-enabled --quiet umami-backup.timer || die "umami-backup.timer not enabled"
  systemctl is-active --quiet umami-backup.timer || die "umami-backup.timer is not active"
  stage_ok umami
}

# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------

if [[ -n $LOCK_BOOTSTRAP_USER ]]; then
  stage_lock_bootstrap
  exit 0
fi

if [[ -n $AUTHORIZED_KEYS_FILE ]]; then
  validate_authorized_keys "$AUTHORIZED_KEYS_FILE"
fi

stage_base
stage_admin_user
stage_sshd
stage_fail2ban
stage_journald
stage_swap
stage_docker
stage_firewall
stage_platform
stage_nginx
stage_docker_cleanup
stage_beszel
stage_umami

cat <<EOF

[provision] All stages complete.

Manual next steps:
  1. Install the Cloudflare Origin CA certificates, then re-run this script:
       /etc/ssl/cloudflare/origin.pem
       /etc/ssl/cloudflare/origin.key   (mode 600, owner root:root)
       /etc/ssl/cloudflare/naferj.com/origin.pem
       /etc/ssl/cloudflare/naferj.com/origin.key   (mode 600, owner root:root)
  2. Confirm admin SSH access, then lock the bootstrap account:
       sudo $0 --admin-user $ADMIN_USER --lock-bootstrap-user $BOOTSTRAP_USER
  3. Beszel: if the agent was not started, set KEY= and TOKEN= in
     ~$(user_home "$ADMIN_USER")/platform/beszel/.env
     (see the warning printed by the beszel stage) and re-run.
  4. Umami: back up $(user_home "$ADMIN_USER")/platform/umami/.env to the
     password manager and change the default admin password (admin/umami) on
     first login at https://stats.naferj.com.
EOF
