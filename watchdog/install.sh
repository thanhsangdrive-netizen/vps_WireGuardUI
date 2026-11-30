#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MONITOR=/usr/local/sbin/wg-peer-telegram-monitor
BOT=/usr/local/sbin/wg-telegram-command-bot
ENV_FILE=/etc/wg-honey-telegram.env
STATE_DIR=/var/lib/wg-honey-telegram

if [[ $EUID -ne 0 ]]; then
  echo "Run as root: sudo bash $0" >&2
  exit 1
fi
command -v python3 >/dev/null || { echo 'python3 is required' >&2; exit 1; }
command -v systemctl >/dev/null || { echo 'systemd is required' >&2; exit 1; }

install -d -m 750 "$STATE_DIR"
install -m 750 "$ROOT/wg-peer-telegram-monitor" "$MONITOR"
install -m 750 "$ROOT/wg-telegram-command-bot" "$BOT"
install -m 644 "$ROOT/wg-peer-telegram.service" /etc/systemd/system/wg-peer-telegram.service
install -m 644 "$ROOT/wg-peer-telegram.timer" /etc/systemd/system/wg-peer-telegram.timer
install -m 644 "$ROOT/wg-telegram-command-bot.service" /etc/systemd/system/wg-telegram-command-bot.service

if [[ ! -f "$ENV_FILE" ]]; then
  install -m 600 "$ROOT/wg-honey-telegram.env.example" "$ENV_FILE"
else
  chmod 600 "$ENV_FILE"
fi

python3 -m py_compile "$MONITOR" "$BOT"
systemctl daemon-reload

if grep -Eq '^(TELEGRAM_BOT_TOKEN|BOT_TOKEN|TG_BOT_TOKEN|TELEGRAM_TOKEN|TOKEN)=replace_with_' "$ENV_FILE" || \
   grep -Eq '^(TELEGRAM_CHAT_ID|CHAT_ID|TG_CHAT_ID|TELEGRAM_CHATID|CHATID)=replace_with_' "$ENV_FILE"; then
  echo "Installed watchdog files. Configure $ENV_FILE with your Telegram token/chat ID, then run:"
  echo "  systemctl enable --now wg-peer-telegram.timer wg-telegram-command-bot.service"
  exit 0
fi

systemctl enable --now wg-peer-telegram.timer wg-telegram-command-bot.service
systemctl start wg-peer-telegram.service

echo 'Watchdog installed and started.'
systemctl --no-pager status wg-peer-telegram.timer wg-telegram-command-bot.service || true
