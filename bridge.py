"""Local CLI and Edge native messaging host (Windows, Python 3.10+)."""

import argparse
import json
import os
import struct
import sys
import threading
import uuid
from concurrent.futures import Future
from concurrent.futures import TimeoutError as ReplyTimeout
from multiprocessing import AuthenticationError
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


def read_exact(stream, size):
    data = bytearray()
    while len(data) < size:
        part = stream.read(size - len(data))
        if not part:
            raise EOFError
        data.extend(part)
    return bytes(data)


def read_frame(stream):
    (size,) = struct.unpack("<I", read_exact(stream, 4))
    if size > 16_000_000:
        raise ValueError("Invalid native message length")
    return json.loads(read_exact(stream, size))


class EdgeChannel:
    """Match replies to outstanding calls and discard expired replies."""

    def __init__(self, output):
        self.output = output
        self.lock = threading.Lock()
        self.pending = {}

    def exchange(self, request, timeout=15):
        if not isinstance(request, dict) or not isinstance(request.get("op"), str):
            raise ValueError("Invalid editor request")
        request_id = uuid.uuid4().hex
        data = encode({**request, "requestId": request_id})
        future = Future()
        with self.lock:
            self.pending[request_id] = future
        try:
            self.output.write(struct.pack("<I", len(data)) + data)
            self.output.flush()
            return future.result(timeout=timeout)
        except ReplyTimeout:
            return {"error": "编辑页响应超时，请读取草稿后再决定是否重试"}
        finally:
            with self.lock:
                self.pending.pop(request_id, None)

    def receive(self, reply):
        if isinstance(reply, dict) and isinstance(reply.get("requestId"), str):
            with self.lock:
                future = self.pending.get(reply["requestId"])
                if future and not future.done():
                    future.set_result(reply)


def serve_clients(listener, channel):
    while True:
        try:
            with listener.accept() as client:
                if not client.poll(5):
                    continue
                try:
                    request = json.loads(client.recv_bytes(LIMIT))
                    response = encode(channel.exchange(request))
                except (ValueError, BufferError, OSError) as exc:
                    response = encode({"error": str(exc)})
                client.send_bytes(response)
        except (AuthenticationError, EOFError, BufferError, OSError):
            continue


def host():
    address, key = endpoint()
    channel = EdgeChannel(sys.stdout.buffer)
    with Listener(address, family="AF_PIPE", authkey=key) as listener:
        threading.Thread(
            target=serve_clients, args=(listener, channel), daemon=True
        ).start()
        try:
            while True:
                channel.receive(read_frame(sys.stdin.buffer))
        except (EOFError, ValueError, OSError):
            return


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
                "layout",
                "show_passage",
                "replace_passage",
                "fit_caption",
                "fit_banner",
                "align_credits",
                "screenshot",
            ],
        )
        parser.add_argument(
            "--payload",
            type=json.loads,
            help="JSON argument for the selected operation",
        )
        parser.add_argument("--file", type=Path, help="UTF-8 正文文件")
        args = parser.parse_args()
        try:
            content = args.payload
            if args.op in {"append", "replace"} or args.op.startswith("set_"):
                if args.file is None and not isinstance(content, str):
                    parser.error("写入正文需要 --file")
            if args.file is not None:
                if args.payload is not None:
                    parser.error("Choose either --file or --payload")
                content = args.file.read_text(encoding="utf-8-sig")
            print(json.dumps(command(args.op, content), ensure_ascii=False))
        except (OSError, RuntimeError, ValueError) as error:
            sys.exit(f"请检查扩展连接和编辑页。{error}")
