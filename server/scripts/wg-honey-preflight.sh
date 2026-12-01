#!/bin/sh
# wgui-managed-honey-preflight-v1
# ExecStartPre checker for Honey interfaces. Uses the same validator as UI Preflight.
set -eu
iface="\${1:-}"
case "$iface" in
  wg-honey-r[1-9]|wg-honey-r[1-9][0-9]|wg-honey-r1[0-9][0-9]|wg-honey-r2[0-4][0-9]|wg-honey-r250) ;;
  *)
    echo "Honey preflight: expected a valid wg-honey-rN interface (1-250)" >&2
    exit 2
    ;;
esac
exec /usr/bin/python3 /usr/local/sbin/wg-honey-dynamic.py preflight "$iface"
