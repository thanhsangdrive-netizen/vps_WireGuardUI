#!/usr/bin/env bash
set -Eeuo pipefail

MONITOR=/usr/local/sbin/wg-peer-telegram-monitor
BOT=/usr/local/sbin/wg-telegram-command-bot
ENV_FILE=/etc/wg-honey-telegram.env
STATE_DIR=/var/lib/wg-honey-telegram
UNITS=(
  wg-peer-telegram.timer
  wg-peer-telegram.service
  wg-telegram-command-bot.service
)

if [[ $EUID -ne 0 ]]; then
  echo "Run as root: sudo bash $0" >&2
  exit 1
fi
command -v systemctl >/dev/null || { echo 'systemctl is required' >&2; exit 1; }

echo "Stopping and disabling watchdog services..."
systemctl disable --now wg-peer-telegram.timer wg-telegram-command-bot.service 2>/dev/null || true
systemctl stop wg-peer-telegram.service 2>/dev/null || true

echo "Removing watchdog service units and executables..."
rm -f \
  /etc/systemd/system/wg-peer-telegram.timer \
  /etc/systemd/system/wg-peer-telegram.service \
  /etc/systemd/system/wg-telegram-command-bot.service \
  "$MONITOR" "$BOT"
systemctl daemon-reload
systemctl reset-failed "\${UNITS[@]}" 2>/dev/null || true

# Remove Telegram credentials on uninstall. Preserve the monitor state/history
# directory so reinstalling does not unexpectedly discard peer/network history.
rm -f "$ENV_FILE"

echo "Watchdog uninstalled. Telegram credentials removed."
if [[ -d "$STATE_DIR" ]]; then
  echo "Monitor state preserved at $STATE_DIR."
fi
