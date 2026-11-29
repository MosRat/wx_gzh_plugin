"""Protocol checks use a disposable Windows profile and synthetic messages."""

import json
import os
import secrets
import struct
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(os.name == "nt", "Windows native host")
class BridgeTests(unittest.TestCase):
    def test_cli_and_native_host_round_trip(self):
        with tempfile.TemporaryDirectory() as directory:
            profile = Path(directory) / "WxDraftAgent"
            profile.mkdir()
            (profile / "key").write_bytes(secrets.token_bytes(32))
            env = {**os.environ, "LOCALAPPDATA": directory}
            entry = [sys.executable, str(ROOT / "bridge.py")]
            with subprocess.Popen(
                [*entry, "--host"],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                env=env,
            ) as host:
                try:
                    # Queue a synthetic Edge response before starting the CLI client.
                    data = b'{"value":{"ready":true}}'
                    host.stdin.write(struct.pack("<I", len(data)) + data)
                    host.stdin.flush()
                    for _ in range(30):
                        client = subprocess.run(
                            [*entry, "status"], capture_output=True, env=env, timeout=10
                        )
                        if client.returncode == 0:
                            break
                        time.sleep(0.1)
                    self.assertEqual(client.returncode, 0, client.stderr)
                    self.assertEqual(json.loads(client.stdout), {"ready": True})
                    (size,) = struct.unpack("<I", host.stdout.read(4))
                    self.assertEqual(json.loads(host.stdout.read(size))["op"], "status")
                finally:
                    host.kill()
