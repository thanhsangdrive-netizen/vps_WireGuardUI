import importlib.util
import json
import os
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "server" / "scripts" / "wg-honey-dynamic.py"
loader = SourceFileLoader("wg_honey_dynamic", str(SCRIPT))
spec = importlib.util.spec_from_loader(loader.name, loader)
dynamic = importlib.util.module_from_spec(spec)
loader.exec_module(dynamic)


class UiOwnedHoneyRoutingTests(unittest.TestCase):
    def setUp(self):
        self.info = {
            "iface": "wg-honey-r1",
            "docker_subnet": "172.30.171.0/24",
            "network": "honey-r1",
            "bridge": "br-honey-r1",
            "docker_table": 1171,
        }

    def write_profile(self, directory):
        path = Path(directory) / "honey-routing.json"
        path.write_text(json.dumps([{
            "id": "test-r1",
            "name": "Honey-R1",
            "configured": True,
            "interfaceName": "wg-honey-r1",
            "subnet": "172.30.171.0/24",
            "gateway": "172.30.171.1",
            "bridgeName": "br-honey-r171",
            "networkName": "honey-r171",
            "table": 20171,
            "priority": 18342,
        }]), encoding="utf-8")
        return path

    def test_loads_ui_profile_as_authoritative_docker_owner(self):
        with tempfile.TemporaryDirectory() as directory:
            self.write_profile(directory)
            profile = dynamic.load_ui_routing_profile(self.info, directory)
        self.assertEqual(profile["networkName"], "honey-r171")
        self.assertEqual(profile["bridgeName"], "br-honey-r171")
        self.assertEqual(profile["table"], 20171)

    def test_no_matching_profile_keeps_legacy_mode(self):
        with tempfile.TemporaryDirectory() as directory:
            (Path(directory) / "honey-routing.json").write_text("[]", encoding="utf-8")
            self.assertIsNone(dynamic.load_ui_routing_profile(self.info, directory))

    def test_invalid_persisted_profile_fails_closed(self):
        with tempfile.TemporaryDirectory() as directory:
            (Path(directory) / "honey-routing.json").write_text("{broken", encoding="utf-8")
            with self.assertRaises(ValueError):
                dynamic.load_ui_routing_profile(self.info, directory)

    def test_ui_managed_preflight_does_not_require_legacy_docker_hooks(self):
        with tempfile.TemporaryDirectory() as directory:
            self.write_profile(directory)
            conf = Path(directory) / "wg-honey-r1.conf"
            conf.write_text(
                "# Managed by WireGuard UI.\n"
                "[Interface]\n"
                "Address = 10.78.171.1/30\n"
                "ListenPort = 51821\n"
                "MTU = 1420\n"
                "Table = off\n"
                "PostUp = echo UI-owned firewall setup\n"
                "PostDown = echo UI-owned firewall cleanup\n"
                "\n[Peer]\n"
                "AllowedIPs = 10.78.171.2/32\n",
                encoding="utf-8",
            )
            with patch.dict(os.environ, {"WGUI_DATA_DIR": directory}), \
                 patch.object(dynamic, "config_collisions", return_value=[]):
                errors = dynamic.preflight_one(conf)
        self.assertEqual(errors, [])

    def test_ui_managed_normalizer_refuses_to_rewrite_config(self):
        with tempfile.TemporaryDirectory() as directory:
            self.write_profile(directory)
            conf = Path(directory) / "wg-honey-r1.conf"
            conf.write_text(
                "[Interface]\nAddress = 10.78.171.1/30\n",
                encoding="utf-8",
            )
            with patch.dict(os.environ, {"WGUI_DATA_DIR": directory}):
                with self.assertRaisesRegex(RuntimeError, "do WireGuard UI quản lý"):
                    dynamic.normalize_new(conf, force=True)


if __name__ == "__main__":
    unittest.main()
