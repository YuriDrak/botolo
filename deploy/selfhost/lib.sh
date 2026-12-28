# shellcheck shell=bash
# Shared by install.sh and appubot-server: where things are, and the steps both of them take. Sourced, never run.
# shellcheck disable=SC2034  # used by the scripts that source this file

readonly APP_ROOT=/opt/appubot              # the program: root's, the service can only read it
readonly RELEASES="$APP_ROOT/releases"      # one folder per built version
readonly CURRENT="$APP_ROOT/current"        # link to the version in use
readonly STATE_ROOT=/var/lib/appubot        # the bots' data
readonly DATA_DIR="$STATE_ROOT/data"
readonly BOTS_DIR="$STATE_ROOT/bots"
readonly OWN_HOME="$STATE_ROOT/home"        # home of the dedicated user
readonly CONF_ROOT=/etc/appubot
readonly ENV_FILE="$CONF_ROOT/appubot.env"      # what the service is told; no secrets
readonly INSTALL_CONF="$CONF_ROOT/install.conf" # what these scripts remember
readonly PRIVATE_DIR="$CONF_ROOT/private"       # the key and the login: the service user's alone
readonly BACKUP_ROOT=/var/backups/appubot
readonly SERVICE=appubot.service
readonly UNIT_FILE="/etc/systemd/system/$SERVICE"
readonly COMMAND_LINK=/usr/local/bin/appubot-server
readonly DEFAULT_USER=appubot
readonly BUILD_USER=appubot-build
readonly CADDY_FILE=/etc/caddy/Caddyfile
readonly CADDY_DIR=/etc/caddy/conf.d
readonly CADDY_SITE="$CADDY_DIR/appubot.caddy"
readonly LOCK_FILE=/run/appubot-admin.lock

DRY_RUN=no
DRY_DIR=''

say()  { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }
warn() { printf 'Warning: %s\n' "$*" >&2; }
die()  { printf 'Error: %s\n' "$*" >&2; exit 1; }

is_root() { [[ $EUID -eq 0 ]]; }
need_root() { is_root || die "this needs root: sudo appubot-server $1"; }

# Runs a command, or only shows it in a dry run.
run() {
  if [[ $DRY_RUN == yes ]]; then
    printf 'would run:'; printf ' %q' "$@"; printf '\n'
  else
    "$@"
  fi
}

# write_file PATH MODE OWNER:GROUP < content. Swapped in whole, so nobody reads half a file. A dry run writes a copy in DRY_DIR.
write_file() {
  local path=$1 mode=$2 owner=$3 tmp
  if [[ $DRY_RUN == yes ]]; then
    mkdir -p "$DRY_DIR$(dirname "$path")"
    cat > "$DRY_DIR$path"
    say "would write: $path ($mode $owner)"
    return
  fi
  tmp=$(mktemp "$path.XXXXXX")
  cat > "$tmp"
  chown "$owner" "$tmp"
  chmod "$mode" "$tmp"
  mv -fT "$tmp" "$path"
}

# conf_get FILE KEY: the last KEY=value line. The file is read, not run.
conf_get() {
  local file=$1 key=$2 line value=''
  [[ -r $file ]] || return 0
  while IFS= read -r line || [[ -n $line ]]; do
    [[ $line == "$key="* ]] && value=${line#*=}
  done < "$file"
  # systemd takes quotes off a value, so this does too
  if [[ $value =~ ^\"(.*)\"$ || $value =~ ^\'(.*)\'$ ]]; then value=${BASH_REMATCH[1]}; fi
  printf '%s' "$value"
}

gateway_port() { local p; p=$(conf_get "$ENV_FILE" APPUBOT_PORT); printf '%s' "${p:-7890}"; }
door_port()    { local p; p=$(conf_get "$ENV_FILE" APPUBOT_DOOR_PORT); printf '%s' "${p:-7891}"; }

service_user() {
  local u; u=$(conf_get "$INSTALL_CONF" SERVICE_USER)
  [[ -n $u ]] || die "AppuBot isn't installed here ($INSTALL_CONF is missing)."
  printf '%s' "$u"
}

home_of() { getent passwd "$1" | cut -d: -f6; }

take_lock() {
  exec 9> "$LOCK_FILE"
  flock -n 9 || die 'another install, update or backup is running. Try again when it is done.'
}

# ask_yes QUESTION: true only for a typed "yes".
ask_yes() {
  local answer=''
  [[ -t 0 ]] || die 'this needs an answer, and there is no terminal to ask in.'
  read -r -p "$1 Type yes to go on: " answer
  [[ $answer == yes ]]
}

# The server's login tool, as the service user and with the service's environment. It gets no terminal of its own (setsid,
# no input) and its output is stripped of control codes: programs of that user, the bots' included, can't type into root's shell.
run_admin() {
  local user home script line
  local -a vars=()
  user=$(service_user)
  home=$(home_of "$user")
  script="$CURRENT/apps/desktop/out/server/admin.js"
  [[ -f $script ]] || die "$script is missing. Install AppuBot again."
  while IFS= read -r line || [[ -n $line ]]; do
    [[ $line =~ ^([A-Z_][A-Z0-9_]*)= ]] && vars+=("${BASH_REMATCH[1]}=$(conf_get "$ENV_FILE" "${BASH_REMATCH[1]}")")
  done < "$ENV_FILE"
  (cd / && runuser -u "$user" -- setsid --wait env -i "HOME=$home" "PATH=$CURRENT/.node/bin:/usr/local/bin:/usr/bin:/bin" "${vars[@]}" \
    "$CURRENT/.node/bin/node" "$script" "$@" < /dev/null 2>&1) | LC_ALL=C tr -d '\000-\010\013-\037\177'
}

gateway_ok() {
  local body
  body=$(curl --noproxy '*' -fsS -m 3 "http://127.0.0.1:$(gateway_port)/api/health" 2>/dev/null) || return 1
  [[ $body == *'"ok":true'* ]]
}

# Any answer will do: the door refuses a visit that doesn't come through your domain, and that is an answer too.
door_ok() {
  local code
  code=$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' -m 3 "http://127.0.0.1:$(door_port)/" 2>/dev/null) || return 1
  [[ $code != 000 ]]
}

main_pid() { systemctl show -p MainPID --value "$SERVICE"; }

# Up, and still the same process a few seconds later: a server that starts and falls over doesn't count.
wait_healthy() {
  local deadline=$((SECONDS + 90)) pid
  while ((SECONDS < deadline)); do
    if gateway_ok && door_ok; then
      pid=$(main_pid)
      sleep 5
      if [[ $pid != 0 && $(main_pid) == "$pid" ]] && gateway_ok; then return 0; fi
    fi
    sleep 1
  done
  return 1
}

# Points CURRENT at a version in one move.
switch_to() {
  local release=$1 tmp="$APP_ROOT/.current.$$"
  ln -sfn "$release" "$tmp"
  mv -fT "$tmp" "$CURRENT"
}

RESTART_AFTER_BACKUP=no
backup_cleanup() {
  rm -f -- "${BACKUP_PARTS[@]}"
  if [[ $RESTART_AFTER_BACKUP == yes ]]; then
    RESTART_AFTER_BACKUP=no
    systemctl start "$SERVICE" || warn "AppuBot did not start again: sudo appubot-server logs"
  fi
}

# make_backup LABEL FOLDER KEEP_STOPPED: stops the service (the only sure way to a consistent copy), writes the data and
# the config as two files, starts it again unless told not to. Sets BACKUP_DATA and BACKUP_CONFIG.
BACKUP_PARTS=()
make_backup() {
  local label=$1 folder=$2 keep_stopped=$3 stamp need free
  stamp=$(date +%Y%m%d-%H%M%S)
  [[ -e $folder ]] || install -d -m 0700 -o root -g root "$folder"
  folder=$(realpath -e "$folder")
  [[ $folder != "$STATE_ROOT"* && $folder != "$CONF_ROOT"* ]] || die 'a backup must go outside the folders it copies.'
  need=$(du -sB1 "$STATE_ROOT" | cut -f1)
  free=$(df --output=avail -B1 "$folder" | tail -n 1 | tr -d ' ')
  ((free > need)) || die "not enough free space in $folder for a backup (up to $((need / 1048576)) MB needed). Free some, or use --to with another disk."

  BACKUP_DATA="$folder/appubot-data-$stamp-$label.tar.gz"
  BACKUP_CONFIG="$folder/appubot-config-$stamp-$label.tar.gz"
  BACKUP_PARTS=("$BACKUP_DATA.part" "$BACKUP_CONFIG.part")
  trap backup_cleanup EXIT
  if systemctl is-active --quiet "$SERVICE"; then
    RESTART_AFTER_BACKUP=yes
    systemctl stop "$SERVICE"
  fi
  # joined with &&: "set -e" does nothing on the left of a ||
  (
    umask 077
    # left out: what can be downloaded again
    tar -C / --anchored --exclude="${OWN_HOME#/}/.cache" --exclude="${OWN_HOME#/}/.npm" \
      --exclude="${DATA_DIR#/}/browsers/chromium" -czf "$BACKUP_DATA.part" "${STATE_ROOT#/}" \
      && tar -C / -czf "$BACKUP_CONFIG.part" "${CONF_ROOT#/}"
  ) || die 'the backup failed; nothing was changed.'
  mv -T "$BACKUP_DATA.part" "$BACKUP_DATA"
  mv -T "$BACKUP_CONFIG.part" "$BACKUP_CONFIG"
  [[ $keep_stopped == yes ]] && RESTART_AFTER_BACKUP=no
  backup_cleanup
  trap - EXIT
}
