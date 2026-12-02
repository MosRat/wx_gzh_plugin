"""Transfer a local article to the connected editor in bounded native messages."""

import base64
import json
import uuid
from pathlib import Path

from .bridge import command

MAX_BYTES = 24 * 1024 * 1024


def read_limited(path, limit):
    with Path(path).open("rb") as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError("Article or image exceeds the import size limit")
    return data


def import_article(html_path, expected_title, images=None):
    html = read_limited(html_path, MAX_BYTES).decode("utf-8-sig")
    assets = {}
    remaining = MAX_BYTES - len(html.encode("utf-8"))
    for name, path in (images or {}).items():
        data = read_limited(path, min(8 * 1024 * 1024, remaining * 3 // 4))
        if data.startswith(b"\x89PNG\r\n\x1a\n"):
            mime = "image/png"
        elif data.startswith(b"\xff\xd8\xff"):
            mime = "image/jpeg"
        else:
            raise ValueError("Local images must be PNG or JPEG")
        assets[name] = f"data:{mime};base64," + base64.b64encode(data).decode("ascii")
        remaining -= len(assets[name])
        if remaining < 0:
            raise ValueError("Article exceeds the import size limit")
    packet = json.dumps(
        {"html": html, "images": assets}, ensure_ascii=False, separators=(",", ":")
    )
    encoded = packet.encode("utf-8")
    if len(encoded) > MAX_BYTES:
        raise ValueError("Encoded article exceeds 24 MiB")
    key = uuid.uuid4().hex

    def send(op, **args):
        return command("rich_" + op, dict(id=key, **args))

    send("begin", title=expected_title, size=len(packet.encode("utf-16-le")) // 2)
    try:
        start = offset = 0
        while start < len(encoded):
            end = min(start + 350_000, len(encoded))
            while end < len(encoded) and encoded[end] & 0xC0 == 0x80:
                end -= 1
            chunk = encoded[start:end].decode("utf-8")
            send("chunk", offset=offset, data=chunk)
            # JavaScript string lengths and offsets use UTF-16 code units.
            offset += len(chunk.encode("utf-16-le")) // 2
            start = end
        count = send("prepare")["uploads"]
        for index in range(count):
            send("upload", index=index)
        return send("commit")
    finally:
        try:
            send("discard")
        except (OSError, RuntimeError, ValueError):
            pass  # The editor also expires abandoned imports.
