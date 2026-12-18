import importlib.util
import json
import tempfile
import time
from importlib.machinery import SourceFileLoader
from pathlib import Path
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "watchdog" / "wg-peer-telegram-monitor"
loader = SourceFileLoader("wg_peer_telegram_monitor", str(SCRIPT))
spec = importlib.util.spec_from_loader(loader.name, loader)
monitor = importlib.util.module_from_spec(spec)
loader.exec_module(monitor)


class MonitorNetworksTests(unittest.TestCase):
    def test_prunes_removed_honey_networks_even_before_probe_interval(self):
        monitor.CHECK_INTERVAL = 300
        state = {
            "last_network_check": int(time.time()),
            "networks": {
                "honey-r1": {"ip": "198.51.100.1", "ok": True},
                "honey-r2": {"ip": "198.51.100.2", "ok": True},
                "unrelated": {"ip": "203.0.113.1", "ok": True},
            },
        }
        containers = {"honeygain-r1": {"networks": ["honey-r1"]}}
        monitor.monitor_networks(state, containers, [])
        self.assertEqual(set(state["networks"]), {"honey-r1", "unrelated"})

    def test_discovers_new_networks_and_updates_only_current_honey_networks(self):
        monitor.CHECK_INTERVAL = 0
        monitor.probe_network = lambda network: ("203.0.113.42", None)
        state = {
            "last_network_check": 0,
            "networks": {"honey-r5": {"ip": "198.51.100.5", "ok": True}},
        }
        containers = {
            "honeygain-r1": {"networks": ["honey-r1", "bridge"]},
            "honeygain-r2": {"networks": ["honey-r2"]},
        }
        monitor.monitor_networks(state, containers, [])
        self.assertEqual(set(state["networks"]), {"honey-r1", "honey-r2"})
        self.assertTrue(state["networks"]["honey-r1"]["ok"])
        self.assertEqual(state["networks"]["honey-r2"]["ip"], "203.0.113.42")

    def test_discovers_configured_ui_profile_networks_even_without_honey_prefix(self):
        monitor.CHECK_INTERVAL = 0
        monitor.probe_network = lambda network: ("203.0.113.99", None)
        with tempfile.TemporaryDirectory() as directory:
            profile_file = Path(directory) / "honey-routing.json"
            profile_file.write_text(json.dumps([
                {"id": "1", "networkName": "custom-egress", "configured": True},
                {"id": "2", "networkName": "pending-net", "configured": False},
            ]), encoding="utf-8")
            original = monitor.ROUTING_PROFILES_FILE
            monitor.ROUTING_PROFILES_FILE = profile_file
            try:
                state = {"last_network_check": 0, "networks": {}}
                monitor.monitor_networks(state, {}, [])
                self.assertEqual(set(state["networks"]), {"custom-egress"})
                self.assertEqual(state["networks"]["custom-egress"]["ip"], "203.0.113.99")
            finally:
                monitor.ROUTING_PROFILES_FILE = original

    def test_skips_restart_when_policy_is_no_or_owned_by_app_watchdog(self):
        monitor.app_watchdog_active = lambda: True
        events = []
        state = {}
        monitor.maybe_restart_stopped("honey-r1", {"profile_id": "p1", "restart_policy": "unless-stopped"}, state, events)
        monitor.maybe_restart_stopped("honey-manual", {"profile_id": "", "restart_policy": "no"}, state, events)
        self.assertEqual(events, [])

    def test_resolves_peer_names_and_server_identity_in_alerts_and_status(self):
        key1 = "H0a1qwuiH4ABCDEFGHIJKLMNOPQRSTUVWXYZpvHlsnQ="
        key2 = "SecondPeerKey123456789012345678901234567890="
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            wg_dir = root / "wireguard"
            data_dir = root / "data"
            wg_dir.mkdir()
            data_dir.mkdir()
            (wg_dir / "wg0.conf").write_text(
                f"[Interface]\nAddress = 10.8.0.1/24\n\n[Peer]\n# Router1\nPublicKey = {key1}\nAllowedIPs = 10.8.0.2/32\n",
                encoding="utf-8",
            )
            (data_dir / "honey-peers.json").write_text(
                json.dumps({"wg-honey-r2": {key2: {"name": "Router2-Honey", "address": "10.78.172.2/32"}}}),
                encoding="utf-8",
            )
            orig_wg_dir = monitor.WG_DIR
            orig_data_dir = monitor.DATA_DIR
            monitor.WG_DIR = wg_dir
            monitor.DATA_DIR = data_dir
            try:
                peer_meta = monitor.load_peer_metadata()
                by_iface_key, _ = peer_meta
                self.assertEqual(by_iface_key.get(("wg0", key1), {}).get("name"), "Router1")
                self.assertEqual(by_iface_key.get(("wg-honey-r2", key2), {}).get("name"), "Router2-Honey")

                state = {
                    "server": {"hostname": "3xui", "host": "203.0.113.10", "label": "3xui (203.0.113.10)"},
                    "interfaces": {"wg0": {key1: "10.8.0.2/32"}},
                    "handshakes": {"wg0": {key1: True}},
                    "handshake_details": {"wg0": {key1: {"age": 42}}},
                    "containers": {},
                    "networks": {},
                }
                events = []
                monitor.monitor_peers(
                    state,
                    {"wg0": {key1: {"age": 600, "healthy": False, "allowed_ips": "10.8.0.2/32"}}},
                    set(),
                    events,
                    peer_meta=peer_meta,
                )
                self.assertEqual(len(events), 1)
                self.assertIn("Router1 (10.8.0.2/32)", events[0])
                self.assertEqual(state["peer_names"]["wg0"][key1], "Router1")

                status_text = monitor.format_status(state)
                self.assertIn("Server: 3xui (203.0.113.10)", status_text)
                self.assertIn("Router1", status_text)
            finally:
                monitor.WG_DIR = orig_wg_dir
                monitor.DATA_DIR = orig_data_dir


if __name__ == "__main__":
    unittest.main()
