#!/usr/bin/env bash
# Remove only the obsolete Honey routing units superseded by WireGuard UI.
# Does not stop or modify any wg-quick tunnel, Docker network/container, route,
# ip rule, or firewall rule. Every removed unit/script/drop-in is backed up.
set -Eeuo pipefail

DATA_DIR="${WGUI_DATA_DIR:-/var/lib/wireguard-ui}"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="$DATA_DIR/legacy-honey-services-backup/$STAMP"
BACKED_UP=0

backup_path() {
  local src="$1"
  [[ -e "$src" ]] || return 0
  local rel="${src#/}"
  mkdir -p "$BACKUP_DIR/$(dirname "$rel")"
  cp -a "$src" "$BACKUP_DIR/$rel"
  BACKED_UP=1
}

remove_unit() {
  local unit="$1"
  local expected="$2"
  local path="/etc/systemd/system/$unit"
  [[ -f "$path" ]] || return 0
  if ! grep -Fq "$expected" "$path"; then
    echo "KEEP: $path không khớp mẫu legacy đã biết; không tự xóa."
    return 0
  fi
  backup_path "$path"
  backup_path "$path.d"
  systemctl disable --now "$unit" >/dev/null 2>&1 || true
  rm -f "$path"
  rm -rf "$path.d"
  echo "REMOVED: $unit"
}

# The old timer duplicated wg-honey-dynamic-watchdog.timer and invoked the same
# Python watchdog through a wrapper. Keep the managed dynamic watchdog only.
TIMER="/etc/systemd/system/wg-honey-watchdog.timer"
if [[ -f "$TIMER" ]] && grep -Fq 'Unit=wg-honey-watchdog.service' "$TIMER"; then
  backup_path "$TIMER"
  systemctl disable --now wg-honey-watchdog.timer >/dev/null 2>&1 || true
  rm -f "$TIMER"
  echo "REMOVED: wg-honey-watchdog.timer"
fi
remove_unit "wg-honey-watchdog.service" "ExecStart=/usr/local/sbin/wg-honey-watchdog"

# Remove the old per-router Docker routing services for the previously
# installed R1/R2/R5 scripts. Never touch wg-quick@wg-honey-rN.service.
for n in 1 2 5; do
  unit="honey-r${n}-routing.service"
  script="/usr/local/sbin/honey-r${n}-routing.sh"
  unit_path="/etc/systemd/system/$unit"
  expected="ExecStart=$script"
  if [[ -f "$unit_path" ]] && grep -Fq "$expected" "$unit_path"; then
    backup_path "$unit_path"
    backup_path "$unit_path.d"
    backup_path "$script"
    systemctl disable --now "$unit" >/dev/null 2>&1 || true
    rm -f "$unit_path" "$script"
    rm -rf "$unit_path.d"
    echo "REMOVED: $unit and legacy script"
  elif [[ -f "$unit_path" ]]; then
    echo "KEEP: $unit_path không khớp ExecStart legacy đã biết; không tự xóa."
  fi
done

systemctl daemon-reload
for unit in wg-honey-watchdog.service honey-r1-routing.service honey-r2-routing.service honey-r5-routing.service; do
  systemctl reset-failed "$unit" >/dev/null 2>&1 || true
done

if [[ "$BACKED_UP" -eq 1 ]]; then
  chmod -R go-rwx "$BACKUP_DIR" 2>/dev/null || true
  echo "BACKUP: $BACKUP_DIR"
else
  echo "BACKUP: không có file legacy nào cần sao lưu."
fi
echo "DONE: chỉ xóa unit legacy đã nhận diện; WireGuard tunnels và Docker state được giữ nguyên."
