"""Smoke-test the installed wheel from outside the source checkout."""

import asyncio
import shutil
import subprocess
from importlib.resources import files

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


async def check():
    resources = files("wechat_draft_editor")
    for name in ("bridge.py", "install.ps1"):
        assert resources.joinpath(name).is_file(), name
    executable = shutil.which("wechat-draft-editor")
    assert executable, "Missing console entry point"
    for subcommand in ("install-host", "bridge"):
        result = subprocess.run(
            [executable, subcommand, "--help"],
            capture_output=True,
            text=True,
            check=False,
        )
        assert result.returncode == 0, result.stderr
    params = StdioServerParameters(command=executable, args=["serve"])
    async with stdio_client(params) as streams, ClientSession(*streams) as client:
        await client.initialize()
        assert "mp_get_regions" in {
            tool.name for tool in (await client.list_tools()).tools
        }


if __name__ == "__main__":
    asyncio.run(check())
