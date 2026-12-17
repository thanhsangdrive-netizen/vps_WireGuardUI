#!/usr/bin/env bash
# Pull the latest WireGuard UI source archive and run its installer non-interactively.
# Designed to run in an independent transient systemd unit (systemd-run) so restarting
# wireguard-ui.service during installation never terminates the update process.
set -Eeuo pipefail
umask 077

DATA_DIR="${WGUI_DATA_DIR:-/var/lib/wireguard-ui}"
TARBALL_URL="${WGUI_TARBALL:-https://github.com/thanhsangdrive-netizen/vps_WireGuardUI/archive/refs/heads/main.tar.gz}"
ACTOR="${WGUI_UPDATE_ACTOR:-admin}"
REPO="${WGUI_UPDATE_REPO:-thanhsangdrive-netizen/vps_WireGuardUI}"
BRANCH="${WGUI_UPDATE_BRANCH:-main}"
STARTED_AT="${WGUI_UPDATE_STARTED_AT:-$(date +%s)000}"

STATE_FILE="$DATA_DIR/app-update-state.json"
LOG_FILE="$DATA_DIR/app-update.log"
LOCK_FILE="/run/wgui-self-update.lock"
if [[ ! -d /run ]]; then LOCK_FILE="$DATA_DIR/app-update.lock"; fi

mkdir -p "$DATA_DIR"
chmod 700 "$DATA_DIR" 2>/dev/null || true

touch "$LOG_FILE"
chmod 600 "$LOG_FILE"
exec >>"$LOG_FILE" 2>&1

json_escape() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//$'\n'/\\n}"
  s="${s//$'\r'/}"
  printf '%s' "$s"
}

write_state() {
  local running="$1"
  local ok="$2"
  local finished="$3"
  local code="$4"
  local tmp="${STATE_FILE}.tmp.$$"
  cat >"$tmp" <<EOF
{"action":"app-upgrade","running":$running,"ok":$ok,"startedAt":$STARTED_AT,"finishedAt":$finished,"exitCode":$code,"actor":"$(json_escape "$ACTOR")","repo":"$(json_escape "$REPO")","branch":"$(json_escape "$BRANCH")"}
EOF
  chmod 600 "$tmp"
  mv -f "$tmp" "$STATE_FILE"
}

TMP=""
FINALIZED=0
finalize() {
  local rc=$?
  if [[ -n "$TMP" && -d "$TMP" ]]; then rm -rf "$TMP"; fi
  if [[ $FINALIZED -eq 0 ]]; then
    FINALIZED=1
    local now_ms
    now_ms="$(date +%s)000"
    if [[ $rc -eq 0 ]]; then
      echo ""
      echo "WireGuard UI update completed successfully."
      write_state "false" "true" "$now_ms" "0"
    else
      echo ""
      echo "WireGuard UI update failed (exit code $rc)."
      write_state "false" "false" "$now_ms" "$rc"
    fi
  fi
  exit "$rc"
}
trap finalize EXIT

if [[ ! "$TARBALL_URL" =~ ^https://[^[:space:]]+$ ]]; then
  echo "Error: WGUI_TARBALL must be a valid https:// URL."
  exit 1
fi

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "Another WireGuard UI update is already running."
  exit 1
fi

write_state "true" "null" "null" "null"

echo "Starting WireGuard UI full update..."
echo "Source: $TARBALL_URL"
echo "Time: $(date -Is)"
echo ""

TMP="$(mktemp -d)"
echo "==> Downloading latest source archive"
curl -fsSL --retry 3 --max-time 180 -o "$TMP/app.tar.gz" "$TARBALL_URL"

if [[ -n "${WGUI_TARBALL_SHA256:-}" ]]; then
  echo "==> Verifying archive checksum"
  echo "$WGUI_TARBALL_SHA256  $TMP/app.tar.gz" | sha256sum -c --quiet -
fi

echo "==> Extracting source archive"
mkdir -p "$TMP/src"
tar -xzf "$TMP/app.tar.gz" -C "$TMP/src" --strip-components=1

if [[ ! -f "$TMP/src/install.sh" || ! -f "$TMP/src/server/index.js" ]]; then
  echo "Error: Downloaded archive does not contain install.sh and server/index.js."
  exit 1
fi

echo "==> Running latest installer (preserving data, settings and active VPN tunnels)"
WGUI_TARBALL="$TARBALL_URL" bash "$TMP/src/install.sh"
