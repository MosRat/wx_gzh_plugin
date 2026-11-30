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
        if not isinstance(reply, dict) or not ({"value", "error"} & reply.keys()):
            raise RuntimeError("编辑页返回无效响应")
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
        self.write_lock = threading.Lock()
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
            with self.write_lock:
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
    slots = threading.BoundedSemaphore(8)

    def handle(client):
        try:
            with client:
                if not client.poll(5):
                    return
                try:
                    request = json.loads(client.recv_bytes(LIMIT))
                    response = encode(channel.exchange(request))
                except (ValueError, BufferError, OSError) as exc:
                    response = encode({"error": str(exc)})
                client.send_bytes(response)
        except (EOFError, BufferError, OSError):
            pass
        finally:
            slots.release()

    while True:
        try:
            client = listener.accept()
            if slots.acquire(blocking=False):
                threading.Thread(target=handle, args=(client,), daemon=True).start()
            else:
                with client:
                    client.send_bytes(encode({"error": "Native host is busy"}))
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


def main(argv=None):
    if argv is None and sys.argv[1:2] == ["--host"]:
        host()
    else:
        parser = argparse.ArgumentParser(
            prog="wechat-draft-editor bridge" if argv is not None else None
        )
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
        args = parser.parse_args(argv)
        try:
            content = args.payload
            strings = {
                "append",
                "replace",
                "set_title",
                "set_author",
                "set_summary",
                "fit_banner",
                "show_passage",
            }
            if args.file is not None:
                if args.op not in strings or args.payload is not None:
                    parser.error(
                        "--file requires a text operation and cannot be combined with --payload"
                    )
                content = args.file.read_text(encoding="utf-8-sig")
            if args.op in strings and not isinstance(content, str):
                parser.error(f"{args.op} requires a string --payload or a UTF-8 --file")
            if args.op == "replace_passage" and not isinstance(content, dict):
                parser.error(
                    "replace_passage requires an object --payload with oldText and newText"
                )
            if args.op == "fit_caption" and not isinstance(content, list):
                parser.error("fit_caption requires an array --payload")
            print(json.dumps(command(args.op, content), ensure_ascii=False))
        except (OSError, RuntimeError, ValueError) as error:
            sys.exit(f"请检查扩展连接和编辑页。{error}")


if __name__ == "__main__":
    main()
