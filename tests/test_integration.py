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
                    "mp_import_rich_article",
                    "mp_replace_passage",
                    "mp_visual_verify",
                    "mp_device_preview",
                    "mp_align_credits",
                    "mp_save_draft",
                }
                <= names
            )


class EditorTests(unittest.TestCase):
    def test_focused_article_frame(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="msedge")
            page = browser.new_page()
            page.set_content(
                '<iframe id="ueditor_1"></iframe><iframe id="ueditor_2"></iframe>'
            )
            for i, frame in enumerate(page.frames[1:]):
                frame.set_content(f"<body contenteditable>Article {i}</body>")
            page.frames[2].locator("body").focus()
            for script in ("editor-support.js", "editor.js"):
                page.evaluate((ROOT / "extension" / script).read_text("utf-8"))
            self.assertEqual(
                page.evaluate("wxDraftCommand({op:'read'})")["text"], "Article 1"
            )
            browser.close()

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
            for script in ["editor-support.js", "templates.js"]:
                page.evaluate((ROOT / "extension" / script).read_text("utf-8"))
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

            def call(op, text=None):
                return page.evaluate(
                    "arg => wxDraftCommand(arg)", {"op": op, "text": text}
                )

            self.assertEqual(call("set_title", "New title")["value"], "New title")
            call("replace", "Alpha")
            call("append", "Beta")
            self.assertIn("Beta", call("read")["text"])
            call("replace_passage", {"oldText": "Beta", "newText": ""})
            self.assertNotIn("Beta", call("read")["text"])
            field = page.locator("#ueditor_0 .ProseMirror")
            field.evaluate("(el) => el.innerHTML = '<p>A  remove  B</p>'")
            call("replace_passage", {"oldText": "remove", "newText": ""})
            self.assertEqual(call("read")["text"].split(), ["A", "B"])
            for markup in (
                "<p>First<br>Second end</p>",
                "<p>First</p><p>Second end</p>",
            ):
                field.evaluate("(el, html) => el.innerHTML = html", markup)
                call(
                    "replace_passage", {"oldText": "First Second", "newText": "Merged"}
                )
                self.assertEqual(call("read")["text"], "Merged end")
                self.assertIn("Merged", call("show_passage", "Merged")["text"])
            field.evaluate(
                """el => el.innerHTML = '<p><b>One</b><i>   two</i><span hidden> secret</span></p>'"""
            )
            call("replace_passage", {"oldText": "One two", "newText": "New"})
            self.assertEqual(call("read")["text"], "New")
            field.evaluate(
                """el => el.innerHTML = '<section><p>图文丨A</p><p>排版丨B</p></section><section style="background-image:linear-gradient(red,red),url(data:,)"><p>Heading</p></section><section style="display: flex"><section></section><section><img src="data:,"></section><section><p>Test caption</p></section><section><img src="data:,"></section><section></section></section>'"""
            )
            self.assertTrue(call("align_credits")["aligned"])
            self.assertTrue(call("fit_banner", "Heading")["verified"])
            self.assertTrue(call("fit_caption", ["Test ", "caption"])["verified"])
            self.assertGreater(call("layout")["blockCount"], 2)
            page.evaluate(
                """() => {const b=document.createElement('button');b.textContent='保存草稿';b.onclick=()=>document.body.dataset.saved='yes';document.body.append(b)}"""
            )
            self.assertTrue(call("save")["clicked"])
            self.assertEqual(page.locator("body").get_attribute("data-saved"), "yes")
            browser.close()
