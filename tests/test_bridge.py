"""Native protocol tests use synthetic messages and a disposable Windows key."""

import io
import json
import os
import secrets
import struct
import subprocess
import sys
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from multiprocessing.connection import Client
from pathlib import Path

from wechat_draft_editor.bridge import LIMIT, EdgeChannel, read_frame

ROOT = Path(__file__).resolve().parents[1]


def frame(value):
    data = json.dumps(value).encode()
    return struct.pack("<I", len(data)) + data


class SmallReads(io.BytesIO):
    def read(self, size):
        return super().read(min(2, size))


class FrameTests(unittest.TestCase):
    def test_fragmentation_and_truncation(self):
        packet = frame({"value": "demo"})
        self.assertEqual(read_frame(SmallReads(packet)), {"value": "demo"})
        for cut in (0, 2, len(packet) - 1):
            with self.subTest(cut=cut), self.assertRaises(EOFError):
                read_frame(SmallReads(packet[:cut]))
        with self.assertRaises(ValueError):
            read_frame(io.BytesIO(struct.pack("<I", 16_000_001)))

    def test_late_reply_cannot_complete_next_call(self):
        output = io.BytesIO()
        channel = EdgeChannel(output)
        self.assertIn("error", channel.exchange({"op": "first"}, timeout=0))
        reader = io.BytesIO(output.getvalue())
        first = read_frame(reader)
        with ThreadPoolExecutor(1) as pool:
            next_call = pool.submit(channel.exchange, {"op": "second"}, 3)
            for _ in range(100):
                if len(output.getvalue()) > reader.tell():
                    break
                time.sleep(0.01)
            second = read_frame(io.BytesIO(output.getvalue()[reader.tell() :]))
            channel.receive({**first, "value": "stale"})
            self.assertFalse(next_call.done())
            channel.receive({**second, "value": "current"})
            self.assertEqual(next_call.result()["value"], "current")


@unittest.skipUnless(os.name == "nt", "Windows native host")
class BridgeTests(unittest.TestCase):
    def test_bad_client_then_cli_round_trip(self):
        with tempfile.TemporaryDirectory() as directory:
            key = secrets.token_bytes(32)
            profile = Path(directory) / "WxDraftAgent"
            profile.mkdir()
            (profile / "key").write_bytes(key)
            env = {**os.environ, "LOCALAPPDATA": directory}
            entry = [sys.executable, str(ROOT / "bridge.py")]
            with subprocess.Popen(
                [*entry, "--host"],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                env=env,
            ) as host:
                try:
                    for _ in range(100):
                        try:
                            bad = Client(
                                r"\\.\pipe\wx-draft-" + key[:12].hex(),
                                family="AF_PIPE",
                                authkey=key,
                            )
                            break
                        except FileNotFoundError:
                            time.sleep(0.05)
                    else:
                        self.fail("host did not start")
                    with bad:
                        try:
                            bad.send_bytes(b"x" * (LIMIT + 1))
                        except BrokenPipeError:
                            pass
                        if bad.poll(2):
                            try:
                                bad.recv_bytes()
                            except (EOFError, OSError):
                                pass
                    # Leave one Edge request unanswered while a second client completes.
                    slow = subprocess.Popen(
                        [*entry, "status"],
                        stdout=subprocess.PIPE,
                        stderr=subprocess.PIPE,
                        env=env,
                    )
                    self.addCleanup(slow.kill)
                    stalled = read_frame(host.stdout)
                    with subprocess.Popen(
                        [*entry, "layout", "--payload", '{"offset":2}'],
                        stdout=subprocess.PIPE,
                        env=env,
                    ) as client:
                        request = read_frame(host.stdout)
                        self.assertEqual(request["text"], {"offset": 2})
                        host.stdin.write(
                            frame(
                                {
                                    "requestId": request["requestId"],
                                    "value": {"ready": True},
                                }
                            )
                        )
                        host.stdin.flush()
                        out, _ = client.communicate(timeout=5)
                        self.assertEqual(json.loads(out), {"ready": True})
                    _, err = slow.communicate(timeout=20)
                    self.assertNotEqual(slow.returncode, 0, err)
                    host.stdin.write(frame({**stalled, "value": "late"}))
                    host.stdin.flush()
                    with subprocess.Popen(
                        [*entry, "status"], stdout=subprocess.PIPE, env=env
                    ) as retry:
                        request = read_frame(host.stdout)
                        host.stdin.write(
                            frame(
                                {
                                    "requestId": request["requestId"],
                                    "value": "recovered",
                                }
                            )
                        )
                        host.stdin.flush()
                        self.assertEqual(
                            json.loads(retry.communicate(timeout=5)[0]), "recovered"
                        )
                    host.stdin.close()
                    self.assertEqual(host.wait(timeout=5), 0)
                finally:
                    host.kill()
