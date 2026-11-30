# VPS WireGuard + Honeygain watchdog

This directory contains the monitor and Telegram command listener extracted from the VPS setup and packaged for repeatable installation.

## What it monitors

- WireGuard interfaces and peer changes, allowed IP changes and handshake age.
- Honeygain Docker containers, stopped-container recovery (limited to 3 restarts/hour with a 15-minute minimum gap), log fingerprints and auth/device-name errors.
- Internet reachability and public IP for Docker networks named `honey-*` (requires the `curlimages/curl:8.12.1` image to already exist; the monitor does not pull it automatically).
- Telegram alert retry queue and state under `/var/lib/wg-honey-telegram/`.

The periodic monitor runs every 120 seconds. The command bot is a separate long-running systemd service. Supported commands include `/status`, `/peers`, `/ips`, `/containers`, `/logs <container> [lines]`, `/restart <container>`, and `/help`. The bot validates the chat ID and re-inspects a target container before restart.

## Install / update

From the repository root on the VPS:

```bash
sudo bash watchdog/install.sh
```

The installer preserves an existing `/etc/wg-honey-telegram.env`. If it creates a new environment file, fill `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` before enabling services. Keep that file mode `600`; do not commit it.

## Useful commands

```bash
systemctl status wg-peer-telegram.timer wg-telegram-command-bot.service
journalctl -u wg-peer-telegram.service -n 80 --no-pager
journalctl -u wg-telegram-command-bot.service -n 80 --no-pager
cat /var/lib/wg-honey-telegram/wg-peer-state.json
```

The UI integration reads a sanitized summary only; it never returns the complete peer public keys or Telegram secrets. Watchdog polling and alerting remain independent of the WireGuardUI Node process.
