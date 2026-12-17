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


if __name__ == "__main__":
    unittest.main()
