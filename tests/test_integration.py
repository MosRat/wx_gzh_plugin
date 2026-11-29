"""Exercise stdio discovery and editor binding without a real account."""

import pathlib
import sys
import unittest

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]


class MCPTests(unittest.IsolatedAsyncioTestCase):
    async def test_stdio_tools(self):
        params = StdioServerParameters(
            command=sys.executable, args=[str(ROOT / "agent.py")]
        )
        async with (
            stdio_client(params) as (reader, writer),
            ClientSession(reader, writer) as client,
        ):
            await client.initialize()
            names = {tool.name for tool in (await client.list_tools()).tools}
            self.assertTrue(
                {
                    "mp_get_regions",
                    "mp_replace_passage",
                    "mp_visual_verify",
                    "mp_device_preview",
                    "mp_align_credits",
                    "mp_save_draft",
                }
                <= names
            )


class EditorTests(unittest.TestCase):
    def test_title_focus_does_not_redirect_body_edits(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="msedge")
            page = browser.new_page()
            page.set_content("""
                <div id="js_title_main"><div class="title-editor__input">
                  <div class="ProseMirror" contenteditable>Title</div>
                </div></div>
                <div id="ueditor_0"><div class="rich_media_content">
                  <div class="ProseMirror" contenteditable><p>Sample body</p></div>
                </div></div>
            """)
            page.locator("#js_title_main .ProseMirror").focus()
            self.assertTrue(
                page.evaluate((ROOT / "extension/editor.js").read_text("utf-8"))[
                    "ready"
                ]
            )
            page.evaluate(
                "wxDraftCommand({op:'replace_passage',text:{oldText:'Sample',newText:'Updated'}})"
            )
            fields = page.evaluate("wxDraftCommand({op:'regions'})")["fields"]
            self.assertEqual(fields["body"]["text"], "Updated body")
            self.assertEqual(fields["title"]["value"], "Title")
            browser.close()
