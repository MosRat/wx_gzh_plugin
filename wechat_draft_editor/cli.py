"""Console entry point for the MCP server and Windows host installer."""

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path


def main():
    if sys.argv[1:2] == ["bridge"]:
        from .bridge import main as bridge_main

        return bridge_main(sys.argv[2:])
    parser = argparse.ArgumentParser(prog="wechat-draft-editor")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("serve", help="Run the MCP server over stdio")
    install = commands.add_parser(
        "install-host", help="Register the native host for Edge"
    )
    install.add_argument(
        "--extension-id", required=True, help="ID from edge://extensions"
    )
    install.add_argument("--rotate-key", action="store_true")
    commands.add_parser(
        "bridge",
        help="Run a local bridge CLI operation (e.g. status, read, regions)",
    )
    rich = commands.add_parser(
        "import-html", help="Replace the connected draft body from local HTML"
    )
    rich.add_argument("html_path")
    rich.add_argument("--expected-title", required=True)
    rich.add_argument(
        "--image", nargs=2, action="append", metavar=("CID", "PATH"), default=[]
    )
    args = parser.parse_args()
    if args.command == "import-html":
        from .rich_import import import_article

        try:
            result = import_article(
                args.html_path, args.expected_title, dict(args.image)
            )
        except (OSError, RuntimeError, ValueError) as error:
            parser.exit(1, f"{error}\n")
        print(json.dumps(result, ensure_ascii=False))
        return
    if args.command == "serve":
        from .agent import server

        server.run()
        return
    if os.name != "nt":
        parser.error("The Edge native host requires Windows")
    if not re.fullmatch("[a-p]{32}", args.extension_id):
        parser.error("Expected a 32-character Edge extension ID (a-p)")
    script = Path(__file__).with_name("install.ps1")
    command = [
        "powershell.exe",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        str(script),
        "-ExtensionId",
        args.extension_id,
        "-PythonCommand",
        sys.executable,
    ]
    if args.rotate_key:
        command.append("-RotateKey")
    return subprocess.run(command, check=False).returncode
