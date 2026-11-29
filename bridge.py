"""Local CLI and Edge native messaging host (Windows, Python 3.10+)."""

import argparse
import json
import os
import queue
import struct
import sys
import threading
from multiprocessing.connection import Client, Listener
from pathlib import Path

LIMIT = 950_000


def endpoint():
    if os.name != "nt":
        raise OSError("本机通信需要 Windows 命名管道")
    key = (Path(os.environ["LOCALAPPDATA"]) / "WxDraftAgent" / "key").read_bytes()
    return r"\\.\pipe\wx-draft-" + key[:12].hex(), key


def encode(value):
    data = json.dumps(value, ensure_ascii=False).encode("utf-8")
    if len(data) > LIMIT:
        raise ValueError("消息超出大小限制")
    return data


def command(op, text=None):
    address, key = endpoint()
    with Client(address, family="AF_PIPE", authkey=key) as client:
        client.send_bytes(encode({"op": op, "text": text}))
        if not client.poll(20):
            raise TimeoutError("页面响应超时，请检查草稿再重试")
        reply = json.loads(client.recv_bytes(LIMIT))
        if "error" in reply:
            raise RuntimeError(reply["error"])
        return reply["value"]


def host():
    address, key = endpoint()
    replies = queue.Queue()

    def read_edge():
        try:
            while True:
                frame = sys.stdin.buffer.read(4)
                (size,) = struct.unpack("<I", frame)
                if size > 16_000_000:
                    break
                reply = json.loads(sys.stdin.buffer.read(size))
                replies.put(reply)
        finally:
            os._exit(0)

    threading.Thread(target=read_edge, daemon=True).start()
    with Listener(address, family="AF_PIPE", authkey=key) as listener:
        while True:
            with listener.accept() as client:
                try:
                    if not client.poll(5):
                        continue
                    payload = client.recv_bytes(LIMIT)
                    sys.stdout.buffer.write(struct.pack("<I", len(payload)) + payload)
                    sys.stdout.buffer.flush()
                    try:
                        reply = replies.get(timeout=15)
                    except queue.Empty:
                        client.send_bytes(
                            encode({"error": "编辑页超时，请检查草稿并重新连接"})
                        )
                        return
                    client.send_bytes(encode(reply))
                except ValueError as exc:
                    client.send_bytes(encode({"error": str(exc)}))
                except (EOFError, BrokenPipeError):
                    continue


if __name__ == "__main__":
    if sys.argv[1:2] == ["--host"]:
        host()
    else:
        parser = argparse.ArgumentParser()
        parser.add_argument(
            "op",
            choices=[
                "status",
                "read",
                "append",
                "replace",
                "save",
                "regions",
                "set_title",
                "set_author",
                "set_summary",
            ],
        )
        parser.add_argument("--file", type=Path, help="UTF-8 正文文件")
        args = parser.parse_args()
        try:
            content = None
            if args.op in {"append", "replace"} or args.op.startswith("set_"):
                if not args.file:
                    parser.error("写入正文需要 --file")
                content = args.file.read_text(encoding="utf-8-sig")
            print(json.dumps(command(args.op, content), ensure_ascii=False))
        except (OSError, RuntimeError, ValueError) as error:
            sys.exit(f"请检查扩展连接和编辑页。{error}")
