#!/usr/bin/env python3
"""Recover only Honeygain app containers owned by WireGuard UI routing profiles.

This watchdog never changes WireGuard interfaces, Docker networks, routes or firewall
rules. It identifies containers by the profile label and verifies image + network.
"""
import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from datetime import datetime

DATA_DIR = Path(os.environ.get("WGUI_DATA_DIR", "/var/lib/wireguard-ui"))
PROFILE_FILE = DATA_DIR / "honey-routing.json"
STATE_FILE = DATA_DIR / "honeygain-watchdog-state.json"
LABEL = "com.vps.wgui.routing-profile"
ERROR_RE = re.compile(r"API Ping Error|context deadline exceeded|service disconnected", re.I)
DISCONNECT_RE = re.compile(r"service disconnected", re.I)
CONNECTED_RE = re.compile(r"service is connected and running|connected and running", re.I)
FATAL_AUTH_RE = re.compile(r"not_valid_uid|invalid credentials|authentication failed|device name already active|tou-accept", re.I)
WINDOW_SECONDS = 300
DISCONNECT_SECONDS = 180
MAX_RESTARTS = 3
RESTART_WINDOW = 1800
RESTART_COOLDOWN = 300


def run(args, timeout=20):
    return subprocess.run(args, text=True, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, timeout=timeout, check=True)


def load_json(path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default


def save_state(state):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
    os.chmod(tmp, 0o600)
    os.replace(tmp, STATE_FILE)
    os.chmod(STATE_FILE, 0o600)


def docker_json(args):
    return json.loads(run(["docker"] + args).stdout)


def parse_log_events(log_text, now=None):
    now = now or time.time()
    errors_by_id, disconnects_by_id, successes = {}, {}, []
    for raw in log_text.splitlines():
        # docker logs --timestamps prefixes each line with RFC3339 timestamp.
        parts = raw.split(" ", 1)
        if len(parts) != 2:
            continue
        stamp, message = parts
        try:
            ts = datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp()
        except ValueError:
            continue
        if ts > now + 60 or ts < now - 86400:
            continue
        is_disconnect = bool(DISCONNECT_RE.search(message))
        # Several Honeygain log lines can describe one timeout. Count at most
        # one API incident per 30-second bucket, plus a separate disconnect event.
        kind = "disconnect" if is_disconnect else "api"
        event_id = f"{int(ts // 30)}:{kind}"
        event = {"ts": ts, "id": event_id}
        if CONNECTED_RE.search(message):
            successes.append(event)
        elif ERROR_RE.search(message):
            errors_by_id[event_id] = event
            if is_disconnect:
                disconnects_by_id[event_id] = event
    return list(errors_by_id.values()), list(disconnects_by_id.values()), successes


def send_telegram(message):
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat_id:
        print("Telegram chưa cấu hình; bỏ qua thông báo.")
        return False
    host = socket.gethostname()
    if host and f"Server: {host}" not in message:
        message = f"{message}\nServer: {host}"
    url = "https://api.telegram.org/bot" + token + "/sendMessage"
    payload = json.dumps({"chat_id": chat_id, "text": message,
                          "disable_web_page_preview": True}).encode()
    req = urllib.request.Request(url, data=payload,
        headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=8) as response:
            return bool(json.loads(response.read().decode()).get("ok"))
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError) as exc:
        print("Telegram notification failed: " + type(exc).__name__)
        return False


def inspect_owned_container(container_id, profile):
    info = docker_json(["inspect", container_id])[0]
    labels = info.get("Config", {}).get("Labels") or {}
    if labels.get(LABEL) != str(profile.get("id")):
        return None
    image = str(info.get("Config", {}).get("Image", ""))
    network_mode = str(info.get("HostConfig", {}).get("NetworkMode", ""))
    if "honeygain" not in image.lower() or network_mode != str(profile.get("networkName")):
        return None
    return info


def recent_restart_times(entry, now):
    values = [float(x) for x in entry.get("restart_times", [])
              if now - RESTART_WINDOW <= float(x) <= now]
    entry["restart_times"] = values
    return values


def process_container(info, profile, state, now):
    cid = info["Id"]
    name = str(info.get("Name", "")).lstrip("/")
    entry = state.setdefault(cid, {"error_ids": [], "disconnect_since": None,
                                   "restart_times": [], "last_restart": 0,
                                   "limit_notified": False, "awaiting_recovery": False})
    status = str(info.get("State", {}).get("Status", "unknown"))
    log_text = ""
    if status == "running":
        try:
            p = run(["docker", "logs", "--timestamps", "--since", "10m",
                     "--tail", "500", cid], timeout=25)
            log_text = (p.stdout or "") + "\n" + (p.stderr or "")
        except Exception as exc:
            print(f"{name}: không đọc được log ({type(exc).__name__})")
            return
    elif status in ("exited", "dead"):
        try:
            p = subprocess.run(["docker", "logs", "--tail", "80", cid], text=True,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15)
            stopped_logs = (p.stdout or "") + "\n" + (p.stderr or "")
            if FATAL_AUTH_RE.search(stopped_logs):
                if not entry.get("auth_notified"):
                    send_telegram(
                        f"⚠️ Honeygain Watchdog: {name} ({profile.get('name')}) dừng do lỗi xác thực/UID hoặc thiếu -tou-accept. Không tự restart; hãy kiểm tra tên device và tài khoản."
                    )
                    entry["auth_notified"] = True
                print(f"{name}: dừng do lỗi auth/UID; bỏ qua restart")
                return
        except Exception:
            pass
    errors, disconnects, successes = parse_log_events(log_text, now)
    known = set(entry.get("error_ids", []))
    new_errors = [e for e in errors if e["id"] not in known]
    entry["error_ids"] = list((known | {e["id"] for e in errors}))[-100:]
    latest_success = max((e["ts"] for e in successes), default=0)
    latest_error = max((e["ts"] for e in errors), default=0)

    if latest_success and latest_success >= latest_error:
        entry["error_ids"] = []
        entry["disconnect_since"] = None
        entry["limit_notified"] = False
        entry["auth_notified"] = False
        if entry.get("awaiting_recovery"):
            send_telegram(
                f"✅ Honeygain Watchdog: {name} ({profile.get('name')}) đã kết nối lại sau khi restart."
            )
            entry["awaiting_recovery"] = False

    active_errors = [e for e in errors if now - WINDOW_SECONDS <= e["ts"] <= now]
    if latest_success and latest_success >= latest_error:
        active_errors = []
    if disconnects:
        first_disconnect = min(e["ts"] for e in disconnects)
        if not entry.get("disconnect_since") or first_disconnect < entry["disconnect_since"]:
            entry["disconnect_since"] = first_disconnect
    if latest_success and latest_success >= latest_error:
        entry["disconnect_since"] = None

    stopped = status in ("exited", "dead")
    reason = None
    if stopped:
        reason = "container đang " + status
    elif len(active_errors) >= 3:
        reason = f"{len(active_errors)} lỗi API/disconnect trong 5 phút"
    elif entry.get("disconnect_since") and now - float(entry["disconnect_since"]) >= DISCONNECT_SECONDS:
        reason = "mất kết nối kéo dài trên 3 phút"

    if not reason:
        print(f"{name}: {status}; lỗi mới={len(new_errors)}; chưa cần restart")
        return

    restarts = recent_restart_times(entry, now)
    if len(restarts) >= MAX_RESTARTS:
        if not entry.get("limit_notified"):
            send_telegram(f"⚠️ Honeygain Watchdog: {name} ({profile.get('name')}) vẫn lỗi: {reason}. Đã đạt {MAX_RESTARTS} lần restart/30 phút; tạm dừng tự động.")
            entry["limit_notified"] = True
        print(f"{name}: đạt giới hạn restart, bỏ qua")
        return
    if now - float(entry.get("last_restart", 0)) < RESTART_COOLDOWN:
        print(f"{name}: đang trong thời gian chờ restart")
        return

    # Re-check ownership immediately before the only mutating action.
    verified = inspect_owned_container(cid, profile)
    if not verified:
        print(f"{name}: ownership/network check failed; refuse restart")
        return
    run(["docker", "restart", "--time", "10", cid], timeout=90)
    entry["restart_times"] = restarts + [now]
    entry["last_restart"] = now
    entry["error_ids"] = []
    entry["disconnect_since"] = None
    entry["limit_notified"] = False
    entry["awaiting_recovery"] = True
    send_telegram(
        f"🔄 Honeygain Watchdog: đã restart container {name}\n"
        f"Profile: {profile.get('name')}\nLý do: {reason}\n"
        f"Giới hạn: tối đa {MAX_RESTARTS} lần/30 phút. Sẽ kiểm tra trạng thái ở chu kỳ tiếp theo."
    )
    print(f"{name}: restart requested ({reason})")


def main():
    profiles = load_json(PROFILE_FILE, [])
    state = load_json(STATE_FILE, {})
    if not isinstance(profiles, list) or not isinstance(state, dict):
        raise RuntimeError("Honey routing profile/state JSON không hợp lệ")
    now = time.time()
    matched = 0
    for profile in profiles:
        if not isinstance(profile, dict) or not profile.get("configured"):
            continue
        profile_id = str(profile.get("id") or "")
        network = str(profile.get("networkName") or "")
        if not profile_id or not network:
            continue
        ids = run(["docker", "ps", "-aq", "--filter", "label=" + LABEL + "=" + profile_id]).stdout.split()
        for cid in ids:
            try:
                info = inspect_owned_container(cid, profile)
                if not info:
                    continue
                matched += 1
                process_container(info, profile, state, now)
            except Exception as exc:
                print(f"Container {cid[:12]}: watchdog error {type(exc).__name__}: {exc}")
    save_state(state)
    print(f"Honeygain watchdog complete; monitored={matched}; profiles={len(profiles)}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print("Honeygain watchdog failed: " + str(exc), file=sys.stderr)
        sys.exit(1)
