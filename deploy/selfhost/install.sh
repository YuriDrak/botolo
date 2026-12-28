#!/usr/bin/env bash
# Installs Botolo as a service on Debian 12 or 13, or brings an installed one up to this version. Safe to run again.
# See docs/self-hosting.md.
set -euo pipefail

# Only the system's own programs, whoever starts this.
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 022

HERE=$(dirname "$(realpath -e "${BASH_SOURCE[0]}")")
SOURCE=$(realpath -e "$HERE/../..")
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"

# Node, when the system's is missing or too old: this version from nodejs.org, and no other file than these two.
# The sums are from https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
readonly NODE_VERSION=24.24.0
readonly NODE_SHA256_AMD64=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17
readonly NODE_SHA256_ARM64=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31

# chromium and fonts: the bots' browser. git, python3, unzip: what bots reach for most. The rest is for this script.
readonly PACKAGES=(ca-certificates chromium curl fonts-dejavu-core fonts-liberation fonts-noto-color-emoji git iproute2 python3 unzip xz-utils)

usage() {
  cat <<'EOF'
Usage: ./deploy/selfhost/install.sh [options]

  --domain NAME        the address you will open, such as bot.example.com
  --no-domain          no public address: reach it through an SSH tunnel
  --user NAME          run as this existing user instead of a new one named "botolo"
  --no-caddy           don't install or touch Caddy: you run your own web server
  --listen ADDRESS     for a proxy in Docker or on another machine: also listen on this address of this machine
                       (127.0.0.1: only here again)
  --trust-proxy LIST   who may connect there: the proxy's address or range, such as 172.18.0.0/16 (commas between)
  --no-node-download   stop if the system has no Node 22.12 or later, instead of getting one from nodejs.org
  --yes                don't ask before starting
  --dry-run            only show what would happen; changes nothing and needs no root
  --help               this text

Run again, it keeps the earlier answers and installs the version in this folder.
EOF
}

DOMAIN=''; DOMAIN_SET=no; RUN_USER=''; USE_CADDY=''; NODE_DOWNLOAD=yes; LISTEN=''; PROXIES=''; ASSUME_YES=no; PLAN_ACCEPTED=no

value_of() { [[ $# -ge 2 && -n $2 && $2 != --* ]] || die "$1 needs a value."; printf '%s' "$2"; }

parse_args() {
  while (($#)); do
    case $1 in
      --domain) DOMAIN=$(value_of "$@"); DOMAIN_SET=yes; shift ;;
      --domain=*) DOMAIN=${1#*=}; DOMAIN_SET=yes; [[ -n $DOMAIN ]] || die '--domain needs a value.' ;;
      --no-domain) DOMAIN=''; DOMAIN_SET=yes ;;
      --user) RUN_USER=$(value_of "$@"); shift ;;
      --user=*) RUN_USER=${1#*=}; [[ -n $RUN_USER ]] || die '--user needs a value.' ;;
      --no-caddy) USE_CADDY=no ;;
      --listen) LISTEN=$(value_of "$@"); shift ;;
      --listen=*) LISTEN=${1#*=}; [[ -n $LISTEN ]] || die '--listen needs a value.' ;;
      --trust-proxy) PROXIES=$(value_of "$@"); shift ;;
      --trust-proxy=*) PROXIES=${1#*=}; [[ -n $PROXIES ]] || die '--trust-proxy needs a value.' ;;
      --no-node-download) NODE_DOWNLOAD=no ;;
      --yes|-y) ASSUME_YES=yes ;;
      --dry-run) DRY_RUN=yes ;;
      --plan-accepted) PLAN_ACCEPTED=yes ;; # this script, starting itself again with sudo
      --help|-h) usage; exit 0 ;;
      *) usage >&2; die "unknown option: $1" ;;
    esac
    shift
  done
}

# A plain host name only: it goes into Caddy's configuration, a URL and the service's environment.
check_domain() {
  local d=$1 label
  [[ ${#d} -le 253 ]] || die 'the domain is too long.'
  [[ $d == *.* ]] || die "\"$d\" is not a full domain. It looks like bot.example.com."
  [[ $d != .* && $d != *. && $d != *..* ]] || die "\"$d\" is not a valid domain."
  [[ $d =~ ^[a-z0-9.-]+$ ]] || die "\"$d\" is not a valid domain. Give the name alone: no https://, no port, no path. Write accented names in their xn-- form."
  local -a labels
  IFS=. read -r -a labels <<< "$d"
  for label in "${labels[@]}"; do
    [[ $label =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]] || die "\"$d\" is not a valid domain (\"$label\")."
  done
  [[ ${labels[-1]} =~ ^([a-z]{2,63}|xn--[a-z0-9-]+)$ ]] || die "\"$d\" is an address or has no valid ending. A public certificate needs a domain name."
  case $d in
    example.com|*.example.com|*.localhost|*.local|*.internal|*.test|*.example|*.invalid) die "\"$d\" can't get a public certificate. Use a domain you own, or --no-domain." ;;
  esac
}

# Where a proxy outside this machine's loopback connects. The server checks these again, and doesn't start on a wrong one.
check_listen() {
  local part
  if [[ -z $LISTEN ]]; then LISTEN=$(conf_get "$ENV_FILE" APPUBOT_DOOR_HOST); fi
  if [[ -z $PROXIES ]]; then PROXIES=$(conf_get "$ENV_FILE" APPUBOT_DOOR_PROXIES); fi
  PROXIES=$(tr -s '[:space:],' ',' <<< "$PROXIES"); PROXIES=${PROXIES#,}; PROXIES=${PROXIES%,}
  case $LISTEN in ''|127.*|::1|localhost) LISTEN=''; PROXIES=''; return ;; esac
  is_ip "$LISTEN" || die "--listen takes an IP address of this machine, not \"$LISTEN\"."
  [[ -n $DOMAIN ]] || die '--listen is for a proxy with a domain and HTTPS: give --domain too.'
  [[ -n $PROXIES ]] || die '--listen needs --trust-proxy: the address or range your proxy connects from.'
  local -a parts
  IFS=, read -r -a parts <<< "$PROXIES"
  for part in "${parts[@]}"; do
    [[ -z $part ]] && continue
    is_ip "${part%/*}" && [[ $part != */* || ${part##*/} =~ ^[0-9]{1,3}$ ]] || die "--trust-proxy takes addresses or ranges like 172.18.0.0/16, not \"$part\"."
    if [[ $part == */* ]]; then
      if [[ $part == *:* ]]; then ((10#${part##*/} >= 16 && 10#${part##*/} <= 128)) || die "the range \"$part\" is not valid or too wide: name your proxy's."
      else ((10#${part##*/} >= 8 && 10#${part##*/} <= 32)) || die "the range \"$part\" is not valid or too wide: name your proxy's."; fi
    fi
  done
  if [[ $LISTEN != 0.0.0.0 && $LISTEN != :: ]] && ! ip -o addr show 2>/dev/null | awk '{sub("/.*", "", $4); print $4}' | grep -qxF "$LISTEN"; then
    warn "this machine doesn't have the address $LISTEN now. Botolo will start listening there when it appears."
  fi
}

is_ip() {
  local n
  if [[ $1 =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]]; then
    for n in "${BASH_REMATCH[@]:1}"; do ((10#$n <= 255)) || return 1; done
  else
    [[ $1 == *:* && $1 =~ ^[0-9A-Fa-f:.]{2,45}$ ]]
  fi
}

# a release's package, built already: it is copied as it is
PREBUILT=no; [[ -f $SOURCE/PREBUILT ]] && PREBUILT=yes

EXISTING=no; RUN_GROUP=''; RUN_HOME=''; PROTECT_HOME=yes; CREATE_USER=no; NODE_FROM=''; NODE_ROOT=''; ARCH=''; MISSING=()

# System Node, only from where the service can reach it too (not nvm in somebody's home).
find_node() {
  local dir v major minor
  for dir in /usr/local /usr; do
    [[ -x $dir/bin/node && -x $dir/bin/npx ]] || continue
    v=$("$dir/bin/node" -p process.versions.node 2>/dev/null) || continue
    IFS=. read -r major minor _ <<< "$v"
    if ((major > 22 || (major == 22 && minor >= 12))); then NODE_FROM="Node $v, already in $dir"; NODE_ROOT=$dir; return; fi
  done
  NODE_ROOT="$APP_ROOT/node-v$NODE_VERSION"
  if [[ -x $NODE_ROOT/bin/node ]]; then NODE_FROM="Node $NODE_VERSION, already in $NODE_ROOT"; return; fi
  [[ $NODE_DOWNLOAD == yes ]] || die "Botolo needs Node 22.12 or later, and Debian 12 and 13 come with an older one.
Either leave out --no-node-download, and this script puts Node $NODE_VERSION from nodejs.org in $NODE_ROOT (checked, and only for Botolo),
or install it yourself (https://nodejs.org/en/download) so that /usr/bin or /usr/local/bin has node and npx."
  NODE_FROM="Node $NODE_VERSION from nodejs.org (checked by SHA-256), into $NODE_ROOT, only for Botolo"
}

# Root runs this folder's scripts and installs its code, so on an update the bots' user must not be able to change it.
check_source() {
  local dir=$SOURCE user=$1
  [[ $SOURCE/ != "$STATE_ROOT"/* && $SOURCE/ != "$APP_ROOT"/* ]] || die "run this from the downloaded source, not from $SOURCE."
  if ! is_root || ! id -u "$user" >/dev/null 2>&1; then return 0; fi
  while ! runuser -u "$user" -- test -w "$dir"; do
    if [[ $dir == / ]]; then
      # no folder above it: then nothing inside it either
      if [[ $PREBUILT == yes ]]; then dir=$(runuser -u "$user" -- find "$SOURCE" ! -type l -writable -print -quit 2>/dev/null) || true
      else dir=$(runuser -u "$user" -- find "$SOURCE" -name node_modules -prune -o ! -type l -writable -print -quit 2>/dev/null) || true; fi
      break
    fi
    dir=$(dirname "$dir")
  done
  [[ -n $dir ]] || return 0
  if [[ $EXISTING == yes ]]; then
    die "the bots run as \"$user\" and can change $dir, so a bot could slip its own code into this update.
Put the source where only root writes and run it from there: sudo git clone <address> /usr/local/src/botolo"
  fi
  warn "the bots will run as \"$user\", who can change $dir. Updates from there will be refused: keep the source in /usr/local/src instead."
}

busy_ports() { ss -Hltn 2>/dev/null | awk '{print $4}' | sed 's/.*://' | sort -un; }

look_around() {
  local os='' release='' saved p
  if [[ -r /etc/os-release ]]; then
    os=$(conf_get /etc/os-release ID); release=$(conf_get /etc/os-release VERSION_ID)
  fi
  if [[ $os != debian || ( $release != 12 && $release != 13 ) ]]; then
    [[ $DRY_RUN == yes ]] || die "this installer is for Debian 12 and 13; this is ${os:-unknown} ${release}."
    warn "this is not Debian 12 or 13 (${os:-unknown} ${release}); a real run would stop here."
  fi
  if [[ ! -d /run/systemd/system ]]; then
    [[ $DRY_RUN == yes ]] || die 'systemd is not running here (a container?). Botolo is installed as a systemd service.'
    warn 'systemd is not running here; a real run would stop here.'
  fi
  ARCH=$(dpkg --print-architecture 2>/dev/null || true)
  [[ $ARCH == amd64 || $ARCH == arm64 ]] || die "Botolo runs on amd64 and arm64, not on \"${ARCH:-unknown}\"."
  local -a parts=(package.json deploy/selfhost/botolo.service deploy/selfhost/Caddyfile.example deploy/selfhost/botolo)
  if [[ $PREBUILT == yes ]]; then
    [[ $(head -n 1 "$SOURCE/PREBUILT") == "$ARCH" ]] || die "this package is for $(head -n 1 "$SOURCE/PREBUILT"), and this machine is $ARCH. Get the source instead and run its deploy/selfhost/install.sh."
    parts+=(apps/desktop/out/server/index.js apps/desktop/out/server/admin.js apps/desktop/out/server/bridge.mjs apps/desktop/out/selfhost/index.html node_modules)
  else
    parts+=(pnpm-lock.yaml apps/desktop/vite.server.config.ts)
  fi
  for p in "${parts[@]}"; do
    [[ -e $SOURCE/$p ]] || die "$SOURCE is not a complete copy of the source: $p is missing."
  done

  # earlier answers
  if [[ -e $CURRENT ]]; then EXISTING=yes; fi
  saved=$(conf_get "$INSTALL_CONF" SERVICE_USER)
  if [[ -n $saved && -n $RUN_USER && $saved != "$RUN_USER" ]]; then
    die "Botolo is set up here for \"$saved\", and its data belongs to that user."
  fi
  RUN_USER=${RUN_USER:-${saved:-$DEFAULT_USER}}
  if [[ $DOMAIN_SET == no ]]; then
    if [[ -f $INSTALL_CONF ]]; then
      DOMAIN=$(conf_get "$INSTALL_CONF" DOMAIN)
    elif [[ $ASSUME_YES == no && $DRY_RUN == no && -t 0 ]]; then
      say 'Which domain will you open Botolo at, such as bot.example.com?'
      read -r -p 'Leave it empty to use an SSH tunnel instead: ' DOMAIN
    fi
  fi
  DOMAIN=${DOMAIN,,}
  if [[ -n $DOMAIN ]]; then check_domain "$DOMAIN"; fi
  check_listen
  USE_CADDY=${USE_CADDY:-$(conf_get "$INSTALL_CONF" USE_CADDY)}
  USE_CADDY=${USE_CADDY:-yes}

  # the user
  [[ $RUN_USER =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || die "\"$RUN_USER\" is not a valid user name."
  [[ $RUN_USER != root && $RUN_USER != "$BUILD_USER" ]] || die "Botolo must not run as $RUN_USER: its bots run commands."
  if id -u "$RUN_USER" >/dev/null 2>&1; then
    [[ $(id -u "$RUN_USER") -ne 0 ]] || die "\"$RUN_USER\" is root under another name. Botolo must not run as root."
    RUN_GROUP=$(id -gn "$RUN_USER")
    RUN_HOME=$(home_of "$RUN_USER")
    [[ $RUN_HOME =~ ^/[A-Za-z0-9._/-]+$ && ( -d $RUN_HOME || $RUN_HOME == "$OWN_HOME" ) ]] || die "\"$RUN_USER\" has no usable home folder (\"$RUN_HOME\")."
    case $(realpath -m "$RUN_HOME")/ in /home/*|/root/*|/run/user/*) PROTECT_HOME=no ;; esac
  else
    [[ $RUN_USER == "$DEFAULT_USER" ]] || die "there is no user \"$RUN_USER\" here. Create it first, or leave --user out."
    CREATE_USER=yes; RUN_GROUP=$DEFAULT_USER; RUN_HOME=$OWN_HOME
  fi
  check_source "$RUN_USER"

  find_node
  local -a wanted=("${PACKAGES[@]}")
  if [[ -n $DOMAIN && $USE_CADDY == yes ]] && ! command -v caddy >/dev/null; then wanted+=(caddy); fi
  for p in "${wanted[@]}"; do
    # shellcheck disable=SC2016  # dpkg-query's own variable
    [[ $(dpkg-query -W -f='${db:Status-Status}' "$p" 2>/dev/null || true) == installed ]] || MISSING+=("$p")
  done

  local busy; busy=$(busy_ports)
  if [[ $EXISTING == no ]]; then
    for p in "$(gateway_port)" "$(door_port)"; do
      if grep -qx "$p" <<< "$busy"; then
        [[ $DRY_RUN == yes ]] || die "port $p is in use by another program. Stop it, or put other ports (APPUBOT_PORT=, APPUBOT_DOOR_PORT=) in $ENV_FILE first."
        warn "port $p is in use here; a real run would stop."
      fi
    done
  fi
  if [[ -n $DOMAIN && $USE_CADDY == yes ]] && grep -qxE '80|443' <<< "$busy" && ! systemctl is-active --quiet caddy 2>/dev/null; then
    [[ $DRY_RUN == yes ]] || die 'another web server already uses port 80 or 443. Run again with --no-caddy and point that server at Botolo: docs/self-hosting.md has an nginx example.'
    warn 'another web server uses port 80 or 443; a real run would stop and suggest --no-caddy.'
  fi
}

show_plan() {
  local memory
  say ''
  if [[ $EXISTING == yes ]]; then say 'Botolo on this machine: update to the version in this folder'; else say 'Botolo on this machine: new installation'; fi
  say ''
  say "  Source     $SOURCE"
  if [[ $CREATE_USER == yes ]]; then say "  Runs as    $RUN_USER, a new user with no password and no sudo"
  else say "  Runs as    $RUN_USER (existing user)"; fi
  say "  Program    $APP_ROOT (root's; the bots can't change it)"
  say "  Data       $STATE_ROOT"
  say "  Settings   $CONF_ROOT (the key and the login in $PRIVATE_DIR)"
  say "  Node       $NODE_FROM"
  say "  Packages   ${MISSING[*]:-all there already}"
  if [[ $PREBUILT == yes ]]; then say '  Build      none: this package is ready to run'
  else say "  Build      as \"$BUILD_USER\", a user of its own, with npm packages (over 1 GB unpacked)"; fi
  say "  Service    $UNIT_FILE, started at every boot"
  say "  Command    $COMMAND_LINK"
  if [[ -n $DOMAIN ]]; then
    say "  Address    https://$DOMAIN"
    if [[ $USE_CADDY == yes ]]; then say "  Caddy      adds $CADDY_SITE, and one import line to $CADDY_FILE if it has none (the old file is kept)"
    else say "  Caddy      not touched: your own web server must send https://$DOMAIN to ${LISTEN:-127.0.0.1}, port $(door_port)"; fi
    if [[ -n $LISTEN ]]; then say "  Proxy      also listens on $LISTEN, and answers only $PROXIES there"; fi
  else
    say "  Address    http://localhost:$(door_port), through an SSH tunnel; nothing is public"
  fi
  if [[ $EXISTING == yes ]]; then say "  Safety     backup in $BACKUP_ROOT before the switch; if the new version doesn't start, the old one comes back"; fi
  say ''
  if [[ $CREATE_USER == no && $RUN_USER != "$DEFAULT_USER" ]]; then
    warn "bots run commands as \"$RUN_USER\" and can read and change everything that user can, SSH keys included."
    if id -nG "$RUN_USER" | tr ' ' '\n' | grep -xE 'sudo|docker|lxd|libvirt|disk|adm' >/dev/null; then
      warn "\"$RUN_USER\" is in a group with extra rights over this machine ($(id -nG "$RUN_USER")). A dedicated user is safer: leave --user out."
    fi
  fi
  memory=$(awk '/^(MemTotal|SwapTotal):/ {s += $2} END {print int(s / 1024)}' /proc/meminfo)
  if [[ $PREBUILT == no ]] && ((memory < 3800)); then
    warn "this machine has $memory MB of memory and swap together. Building the web page needs about 4 GB: add swap first if it fails."
  fi
  if [[ $(sysctl -n kernel.unprivileged_userns_clone 2>/dev/null || echo 1) == 0 || $(sysctl -n user.max_user_namespaces 2>/dev/null || echo 1) == 0 ]]; then
    warn "user namespaces are switched off here, so the bots' browser would run without its own sandbox."
  fi
}

# Goes on as root, with the answers given so far.
become_root() {
  local -a args=(--plan-accepted --yes --user "$RUN_USER")
  if [[ -n $DOMAIN ]]; then args+=(--domain "$DOMAIN"); else args+=(--no-domain); fi
  if [[ $USE_CADDY == no ]]; then args+=(--no-caddy); fi
  args+=(--listen "${LISTEN:-127.0.0.1}")
  if [[ -n $PROXIES ]]; then args+=(--trust-proxy "$PROXIES"); fi
  if [[ $NODE_DOWNLOAD == no ]]; then args+=(--no-node-download); fi
  command -v sudo >/dev/null || die "this needs root and there is no sudo here. Run \"su -\", then: bash $(printf '%q ' "$HERE/install.sh" "${args[@]:1}")"
  exec sudo -- bash "$HERE/install.sh" "${args[@]}"
}

install_packages() {
  ((${#MISSING[@]})) || return 0
  step "Installing packages: ${MISSING[*]}"
  run apt-get update
  run env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${MISSING[@]}"
}

make_users_and_folders() {
  step 'User and folders'
  run install -d -m 0755 -o root -g root "$APP_ROOT" "$RELEASES"
  [[ -d $STATE_ROOT ]] || run install -d -m 0755 -o root -g root "$STATE_ROOT"
  if [[ $CREATE_USER == yes ]]; then
    run useradd --system --user-group --create-home --home-dir "$OWN_HOME" --shell /usr/sbin/nologin --comment 'Botolo and its bots' "$RUN_USER"
  fi
  if [[ $PREBUILT == no ]] && ! id -u "$BUILD_USER" >/dev/null 2>&1; then
    run useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin --comment 'Builds Botolo' "$BUILD_USER"
  fi
  # The top folders are root's, so the bots can't swap what is made in them. Nothing here is done recursively: a bot
  # could have put a link inside.
  run install -d -m 0750 -o root -g "$RUN_GROUP" "$STATE_ROOT" "$CONF_ROOT"
  run install -d -m 0700 -o "$RUN_USER" -g "$RUN_GROUP" "$DATA_DIR" "$BOTS_DIR" "$PRIVATE_DIR"
  if [[ $RUN_HOME == "$OWN_HOME" ]]; then run install -d -m 0700 -o "$RUN_USER" -g "$RUN_GROUP" "$OWN_HOME"; fi
}

install_node() {
  [[ $NODE_ROOT == "$APP_ROOT"/* && ! -x $NODE_ROOT/bin/node ]] || return 0
  step "Node $NODE_VERSION from nodejs.org"
  local platform sum file work="$NODE_ROOT.part"
  case $ARCH in
    amd64) platform=x64; sum=$NODE_SHA256_AMD64 ;;
    arm64) platform=arm64; sum=$NODE_SHA256_ARM64 ;;
  esac
  file="node-v$NODE_VERSION-linux-$platform.tar.xz"
  if [[ $DRY_RUN == yes ]]; then say "would download https://nodejs.org/dist/v$NODE_VERSION/$file, check its SHA-256 is $sum, and unpack it in $NODE_ROOT"; return; fi
  rm -rf -- "${work:?}"
  install -d -m 0755 "$work" "$work/tree"
  curl --proto '=https' --tlsv1.2 -fSL --retry 3 -o "$work/$file" "https://nodejs.org/dist/v$NODE_VERSION/$file"
  if ! (cd "$work" && sha256sum --quiet -c - <<< "$sum  $file"); then
    rm -rf -- "${work:?}"
    die 'the Node download is not the expected file. Nothing was installed from it.'
  fi
  tar -C "$work/tree" --no-same-owner --strip-components=1 -xJf "$work/$file"
  mv -T "$work/tree" "$NODE_ROOT"
  rm -rf -- "${work:?}"
}

BUILD_DIR=''; RELEASE=''
remove_build_dir() { if [[ $BUILD_DIR == "$APP_ROOT"/.build-* ]]; then rm -rf -- "${BUILD_DIR:?}"; fi; }

# A release's package, copied to where versions go. Nothing in use is touched until switch_to.
copy_release() {
  step 'Copying the program'
  local version
  version=$(head -n 1 "$SOURCE/deploy/selfhost/VERSION")
  RELEASE="$RELEASES/$(date +%Y%m%d-%H%M%S)-${version:-unknown}"
  if [[ $DRY_RUN == yes ]]; then say "would copy $SOURCE to $RELEASE, owned by root"; return; fi
  BUILD_DIR=$(mktemp -d "$APP_ROOT/.build-XXXXXX")
  trap remove_build_dir EXIT
  mkdir "$BUILD_DIR/src"
  tar -C "$SOURCE" --exclude=./.node -c . | tar -C "$BUILD_DIR/src" --no-same-owner -x
  ln -s "$NODE_ROOT" "$BUILD_DIR/src/.node"
  chown -Rh root:root "$BUILD_DIR/src"
  chmod -R u-s,g-s,go-w,a+rX "$BUILD_DIR/src"
  mv -T "$BUILD_DIR/src" "$RELEASE"
  remove_build_dir
  trap - EXIT
}

# Builds in a folder of its own as BUILD_USER, who can't see the bots' data, then hands the result to root. Nothing in use
# is touched until switch_to.
build_release() {
  step 'Building (this takes a few minutes)'
  local pnpm version commands need
  pnpm=$(sed -nE 's/^ *"packageManager": *"(pnpm@[0-9]+\.[0-9]+\.[0-9]+)".*/\1/p' "$SOURCE/package.json")
  [[ -n $pnpm ]] || die 'package.json names no pnpm version.'
  version=$(head -n 1 "$SOURCE/deploy/selfhost/VERSION")
  RELEASE="$RELEASES/$(date +%Y%m%d-%H%M%S)-${version:-unknown}"
  commands="npx --yes $pnpm install --frozen-lockfile
cd apps/desktop
npx --yes $pnpm run build:server
npx --yes $pnpm run build:selfhost"
  if [[ $DRY_RUN == yes ]]; then
    say "would copy $SOURCE to $APP_ROOT/.build-*, and there, as $BUILD_USER:"
    while IFS= read -r need; do say "  $need"; done <<< "$commands"
    say "would move the result to $RELEASE, owned by root"
    return
  fi

  BUILD_DIR=$(mktemp -d "$APP_ROOT/.build-XXXXXX")
  trap remove_build_dir EXIT
  chmod 0755 "$BUILD_DIR"
  mkdir "$BUILD_DIR/src" "$BUILD_DIR/home"
  tar -C "$SOURCE" --exclude=node_modules --exclude=.git --exclude=.turbo --exclude='.env' --exclude='.env.*' \
    --exclude=./apps/desktop/out --exclude=./apps/desktop/release -c . | tar -C "$BUILD_DIR/src" --no-same-owner -x
  chown -Rh "$BUILD_USER:$BUILD_USER" "$BUILD_DIR/src" "$BUILD_DIR/home"
  # as a unit of its own: whatever a package's install script leaves running ends with it
  systemd-run --quiet --collect --pipe --wait --service-type=exec --unit="botolo-build-$$" \
    -p User="$BUILD_USER" -p Group="$BUILD_USER" -p WorkingDirectory="$BUILD_DIR/src" \
    -p ProtectSystem=strict -p ReadWritePaths="$BUILD_DIR" -p ProtectHome=yes -p PrivateTmp=yes -p NoNewPrivileges=yes \
    -p InaccessiblePaths="-$STATE_ROOT -$CONF_ROOT -$BACKUP_ROOT" -p Nice=10 \
    --setenv=HOME="$BUILD_DIR/home" --setenv=PATH="$NODE_ROOT/bin:/usr/bin:/bin" --setenv=CI=1 \
    --setenv=ELECTRON_SKIP_BINARY_DOWNLOAD=1 --setenv=NODE_OPTIONS=--max-old-space-size=3072 \
    /bin/bash -euc "$commands" < /dev/null || die 'the build failed; see above. Nothing that was running has changed.'

  for need in apps/desktop/out/server/index.js apps/desktop/out/server/admin.js apps/desktop/out/server/bridge.mjs apps/desktop/out/selfhost; do
    [[ -e $BUILD_DIR/src/$need ]] || die "the build made no $need."
  done
  # root runs these: the originals again, not what the build may have made of them
  rm -rf -- "${BUILD_DIR:?}/src/deploy" "${BUILD_DIR:?}/src/.node"
  install -d -m 0755 "$BUILD_DIR/src/deploy/selfhost"
  install -m 0644 "$HERE/lib.sh" "$HERE/botolo.service" "$HERE/Caddyfile.example" "$BUILD_DIR/src/deploy/selfhost/"
  install -m 0755 "$HERE/install.sh" "$HERE/botolo" "$BUILD_DIR/src/deploy/selfhost/"
  ln -s "$NODE_ROOT" "$BUILD_DIR/src/.node"
  # the package store shares its files with node_modules: gone first, so nobody else holds them
  rm -rf -- "${BUILD_DIR:?}/home"
  chown -Rh root:root "$BUILD_DIR/src"
  chmod -R u-s,g-s,go-w,a+rX "$BUILD_DIR/src"
  mv -T "$BUILD_DIR/src" "$RELEASE"
  remove_build_dir
  trap - EXIT
}

# The settings this script owns, under whatever else the file holds.
env_lines() {
  local url lang old
  if [[ -n $DOMAIN ]]; then url="https://$DOMAIN"; else url="http://localhost:$(door_port)"; fi
  if [[ -r $ENV_FILE ]]; then
    old=$(grep -vE '^APPUBOT_(DATA_DIR|CONFIG_DIR|BOTS_ROOT|PORT|DOOR_PORT|DOOR_HOST|DOOR_PROXIES|PUBLIC_URL)=' "$ENV_FILE" || true)
  else
    lang=$(conf_get /etc/default/locale LANG)
    [[ ${lang,,} == *utf*8* ]] || lang=C.UTF-8
    old="# What Botolo's service is told. Lines you add are kept; after a change: sudo botolo restart
# No passwords or keys here: put those in Botolo itself.
LANG=$lang"
  fi
  printf '%s\n' "$old" \
    "APPUBOT_DATA_DIR=$DATA_DIR" "APPUBOT_CONFIG_DIR=$PRIVATE_DIR" "APPUBOT_BOTS_ROOT=$BOTS_DIR" \
    "APPUBOT_PORT=$(gateway_port)" "APPUBOT_DOOR_PORT=$(door_port)" "APPUBOT_PUBLIC_URL=$url"
  if [[ -n $LISTEN ]]; then printf '%s\n' "APPUBOT_DOOR_HOST=$LISTEN" "APPUBOT_DOOR_PROXIES=$PROXIES"; fi
}

# The commit the source is at, asked as the folder's owner: git refuses another user's folder, and root needn't trust its settings.
source_version() {
  local owner
  if [[ $PREBUILT == yes ]]; then sed -n 2p "$SOURCE/PREBUILT"; return; fi
  owner=$(stat -c %U "$SOURCE")
  if is_root && [[ $owner != root ]]; then
    runuser -u "$owner" -- env "HOME=$(home_of "$owner")" git -C "$SOURCE" describe --always --dirty --abbrev=40 --exclude='*' 2>/dev/null || echo unknown
  else
    git -C "$SOURCE" describe --always --dirty --abbrev=40 --exclude='*' 2>/dev/null || echo unknown
  fi
}

write_settings() {
  local text created version
  text=$(env_lines) || return 1
  write_file "$ENV_FILE" 0640 "root:$RUN_GROUP" <<< "$text" || return 1
  created=$(conf_get "$INSTALL_CONF" CREATED_USER)
  if [[ $CREATE_USER == yes ]]; then created=yes; fi
  version=$(source_version)
  write_file "$INSTALL_CONF" 0644 root:root <<EOF
# Written by install.sh, read by botolo.
SERVICE_USER=$RUN_USER
CREATED_USER=${created:-no}
DOMAIN=$DOMAIN
USE_CADDY=$USE_CADDY
SOURCE=$SOURCE
SOURCE_VERSION=$version
EOF
}

write_unit() {
  sed -e "s|@USER@|$RUN_USER|g" -e "s|@GROUP@|$RUN_GROUP|g" -e "s|@HOME@|$RUN_HOME|g" -e "s|@PROTECT_HOME@|$PROTECT_HOME|g" \
    "$HERE/botolo.service" | write_file "$UNIT_FILE" 0644 root:root
}

start_new_version() {
  if [[ $DRY_RUN == yes ]]; then
    if [[ $EXISTING == yes ]]; then say "would stop Botolo and back it up to $BACKUP_ROOT"; fi
    write_settings
    write_unit
    say "would point $CURRENT at the new version and $COMMAND_LINK at its botolo"
    run systemctl daemon-reload
    run systemctl enable "$SERVICE"
    run systemctl restart "$SERVICE"
    say 'would wait until Botolo answers, and go back to the old version if it does not'
    return
  fi

  local old='' kept='' file ok=yes
  local -a settings=("$ENV_FILE" "$INSTALL_CONF" "$UNIT_FILE")
  if [[ $EXISTING == yes ]]; then
    old=$(realpath -e "$CURRENT")
    kept=$(mktemp -d "$APP_ROOT/.previous-XXXXXX")
    for file in "${settings[@]}"; do if [[ -f $file ]]; then cp -p "$file" "$kept/"; fi; done
    step 'Backing up, with Botolo stopped'
    make_backup before-update "$BACKUP_ROOT" yes
    # interrupted from here on: at least start what is there
    trap 'systemctl start "$SERVICE" || true' EXIT
  fi
  step 'Starting Botolo'
  # A failing step must reach the way back below, so nothing here may end the script.
  { write_settings && write_unit && switch_to "$RELEASE" \
    && ln -sfn "$CURRENT/deploy/selfhost/botolo" "$COMMAND_LINK" \
    && systemctl daemon-reload && systemctl enable --quiet "$SERVICE" && systemctl restart "$SERVICE" && wait_healthy; } || ok=no
  if [[ $ok == yes ]]; then
    trap - EXIT
    if [[ -n $kept ]]; then rm -rf -- "${kept:?}"; fi
    tidy_up "$old"
    say 'Botolo is up.'
    return
  fi

  journalctl -u "$SERVICE" -n 40 --no-pager >&2 || true
  systemctl stop "$SERVICE" || true
  if [[ -z $old ]]; then
    die 'Botolo did not start. It is installed but stopped; its log is above. When the cause is fixed, run this again.'
  fi
  warn 'the new version did not start; going back to the old one.'
  switch_to "$old"
  for file in "${settings[@]}"; do
    if [[ -f $kept/$(basename "$file") ]]; then cp -p "$kept/$(basename "$file")" "$file"; fi
  done
  rm -rf -- "${kept:?}" "${RELEASE:?}"
  systemctl daemon-reload
  systemctl restart "$SERVICE" || true
  trap - EXIT
  wait_healthy || die "the old version did not come back either: sudo botolo logs. The data from before the update is in $BACKUP_DATA (docs/self-hosting.md, \"Restore\")."
  die "the update failed and the old version is running again. The new one ran for a moment on your data; the copy from before is $BACKUP_DATA."
}

# Keeps the version in use and the one before it, and the three newest copies updates made. Your own backups are left alone.
tidy_up() {
  local old=$1 dir kind file
  for dir in "$RELEASES"/*; do
    [[ $dir == "$RELEASE" || $dir == "$old" ]] || rm -rf -- "${dir:?}"
  done
  [[ -d $BACKUP_ROOT ]] || return 0
  for kind in data config; do
    while IFS= read -r file; do rm -f -- "${file:?}"; done \
      < <(find "$BACKUP_ROOT" -maxdepth 1 -type f -name "botolo-$kind-*-before-update.tar.gz" | sort -r | tail -n +4)
  done
}

setup_caddy() {
  [[ -n $DOMAIN && $USE_CADDY == yes ]] || return 0
  step "Caddy: https://$DOMAIN"
  local stamp site old_site old_main had_site=no had_main=no added=no import="import $CADDY_DIR/*.caddy"
  site=$(sed -e "s|^bot\.example\.com {|$DOMAIN {|" -e "s|127\.0\.0\.1:7891|127.0.0.1:$(door_port)|" "$HERE/Caddyfile.example")
  if [[ $DRY_RUN == yes ]]; then
    write_file "$CADDY_SITE" 0644 root:root <<< "$site"
    say "would add \"$import\" to $CADDY_FILE if it isn't there, check it with \"caddy validate\" and reload Caddy"
    return
  fi
  stamp=$(date +%Y%m%d-%H%M%S)
  # next to the Caddyfile, not in conf.d: an import of everything there would read it
  old_site="/etc/caddy/botolo.caddy.before-$stamp"
  old_main="$CADDY_FILE.before-botolo-$stamp"
  install -d -m 0755 "$CADDY_DIR"
  if [[ -f $CADDY_SITE ]]; then had_site=yes; cp -p "$CADDY_SITE" "$old_site"; fi
  if [[ -f $CADDY_FILE ]]; then had_main=yes; fi
  if [[ $had_main == no ]] || ! grep -qE '^[[:space:]]*import[[:space:]]+(/etc/caddy/)?conf\.d/\*(\.caddy)?[[:space:]]*$' "$CADDY_FILE"; then
    added=yes
    if [[ $had_main == yes ]]; then
      cp -p "$CADDY_FILE" "$old_main"
      say "The old $CADDY_FILE is kept as $old_main"
    fi
    { if [[ $had_main == yes ]]; then cat "$CADDY_FILE"; echo; fi
      printf '# added by Botolo: the sites in conf.d\n%s\n' "$import"; } | write_file "$CADDY_FILE" 0644 root:root
  fi
  write_file "$CADDY_SITE" 0644 root:root <<< "$site"

  # as Caddy's own user, so a check leaves no files of root's in its folders
  if ! runuser -u caddy -- env HOME=/var/lib/caddy caddy validate --config "$CADDY_FILE" --adapter caddyfile; then
    if [[ $had_site == yes ]]; then mv -fT "$old_site" "$CADDY_SITE"; else rm -f -- "${CADDY_SITE:?}"; fi
    if [[ $added == yes ]]; then
      if [[ $had_main == yes ]]; then mv -fT "$old_main" "$CADDY_FILE"; else rm -f -- "${CADDY_FILE:?}"; fi
    fi
    die "Caddy refuses the new configuration (see above), so its files are back as they were. Botolo itself is running.
Is https://$DOMAIN already in your Caddyfile? Fix that and run this again, or use --no-caddy."
  fi
  if [[ $had_site == yes ]]; then rm -f -- "${old_site:?}"; fi
  systemctl enable --quiet caddy
  systemctl reload-or-restart caddy || die 'Caddy did not take the new configuration: journalctl -u caddy. Botolo itself is running.'
}

finish() {
  step 'Done'
  if [[ -n $DOMAIN ]]; then
    say "What https://$DOMAIN needs:"
    say "  - DNS: an A record for $DOMAIN with this machine's public IPv4 address (AAAA only if IPv6 really works here)."
    say "  - Ports 80 and 443 (TCP) open from the internet to this machine: firewall, router, or your provider's panel."
    say "  - Never open $(gateway_port) or $(door_port): they are for this machine${LISTEN:+ and your proxy} alone."
    if [[ -n $LISTEN ]]; then say "  - Your proxy: send it to http://$LISTEN, port $(door_port), with WebSockets on. A firewall here must let $PROXIES in."; fi
  else
    say 'Botolo is reachable from this machine alone. On your own computer, open a tunnel and leave it running:'
    say "  ssh -N -L $(door_port):127.0.0.1:$(door_port) YOU@THIS-MACHINE"
    say "then open http://localhost:$(door_port) there."
  fi
  say ''
  if [[ $EXISTING == yes ]]; then say 'Not set up yet? sudo botolo setup'; return; fi
  if [[ $DRY_RUN == yes ]]; then say 'would print the one-time setup link (botolo setup)'; return; fi
  "$CURRENT/deploy/selfhost/botolo" setup || warn 'no setup link yet: sudo botolo setup'
}

main() {
  parse_args "$@"
  if [[ $DRY_RUN == yes ]]; then DRY_DIR=$(mktemp -d); fi
  # the earlier answers are for root to read: without them an update would forget the domain and the proxy
  if ! is_root && [[ -d $CONF_ROOT && ! -r $INSTALL_CONF ]]; then
    if [[ $DRY_RUN == yes ]]; then warn 'Botolo is installed here, and its settings need root: run this with sudo to see the real plan.'
    else
      command -v sudo >/dev/null || die 'Botolo is installed here, and its settings need root: run this as root.'
      say 'Botolo is installed here already. Its settings need root.'
      exec sudo -- bash "$HERE/install.sh" "$@"
    fi
  fi
  look_around
  if [[ $PLAN_ACCEPTED == no ]]; then
    show_plan
    if [[ $ASSUME_YES == no && $DRY_RUN == no ]]; then ask_yes 'Go ahead?' || { say 'Nothing was changed.'; exit 1; }; fi
  fi
  if [[ $DRY_RUN == no ]]; then
    if ! is_root; then become_root; fi
    take_lock
  fi
  install_packages
  make_users_and_folders
  install_node
  if [[ $PREBUILT == yes ]]; then copy_release; else build_release; fi
  start_new_version
  setup_caddy
  finish
  if [[ $DRY_RUN == yes ]]; then say ''; say "Nothing was changed. The files a real run would write are in $DRY_DIR"; fi
}

# one line, read whole: a file that changes under a running script can't change what it does
main "$@"; exit
