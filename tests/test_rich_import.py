"""Run the MCP import orchestration and worker in Edge with a synthetic editor and upload response."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from playwright.sync_api import sync_playwright

from wechat_draft_editor.rich_import import import_article

ROOT = Path(__file__).resolve().parents[1]
CDN = "https://mmbiz.qpic.cn/demo.png"


class RichImportTests(unittest.TestCase):
    def test_import_and_failures(self):
        with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
            browser = pw.chromium.launch(channel="msedge")
            page = browser.new_page()
            uploads = []
            response_code = 0

            def route(request):
                url = request.request.url
                if "/cgi-bin/filetransfer?" in url:
                    uploads.append(request.request.post_data_buffer)
                    request.fulfill(
                        json={"base_resp": {"ret": response_code}, "cdn_url": CDN}
                    )
                elif "/editor?" in url:
                    request.fulfill(
                        content_type="text/html",
                        body='<input id="title" value="Demo"><div class="ProseMirror" contenteditable><p>Original</p></div>',
                    )
                else:
                    request.abort()

            page.route("**/*", route)
            page.goto("https://mp.weixin.qq.com/editor?token=fixture")
            page.evaluate("""() => {
              const event = () => ({addListener(fn){this.fire=fn}});
              const port = {onMessage:event(), onDisconnect:event(), postMessage(m){window.reply=m}};
              window.callWorker = async (r) => {await port.onMessage.fire(r);return window.reply};
              window.chrome = {action:{onClicked:event(),setTitle:async()=>{},setBadgeText:async()=>{}},
                runtime:{connectNative:()=>port}, tabs:{onRemoved:event(),onUpdated:event()},
                scripting:{executeScript:async ({func,args,world})=>{
                  try { return [{documentId:'doc',result:await func(...args)}]; }
                  catch(error) { if(world==='MAIN') return [{}]; throw error; }
                }}};
              document.addEventListener('input', () => {
                const field=document.querySelector('.ProseMirror');
                for(const node of [...field.childNodes]) {
                  if(node.nodeType===3 && !node.data.trim()) node.remove();
                }
              });
            }""")
            for script in (
                "editor-support.js",
                "rich-import.js",
                "editor.js",
                "worker.js",
            ):
                page.add_script_tag(path=str(ROOT / "extension" / script))
            page.evaluate("connect(9,'doc')")
            ops = []

            def call(op, text):
                ops.append(op)
                result = page.evaluate("r=>callWorker(r)", {"op": op, "text": text})
                if "error" in result:
                    raise RuntimeError(result["error"])
                return result["value"]

            html = Path(tmp) / "draft.html"
            img = Path(tmp) / "figure.png"
            img.write_bytes(b"\x89PNG\r\n\x1a\n" + bytes(710000))
            html.write_text(
                '<main>Outside<article><h1 style="color:red" onclick="oops()">Title</h1>\n  <p><b>Hello</b> <i>world</i></p><img src="cid:figure"><img src="cid:figure"><script>bad()</script></article></main>'
            )
            field = page.locator(".ProseMirror")
            with patch("wechat_draft_editor.rich_import.command", side_effect=call):
                with self.assertRaises(RuntimeError):
                    import_article(html, "Other")
                with self.assertRaises(RuntimeError):
                    import_article(html, "Demo")
                response_code = 1
                with self.assertRaisesRegex(RuntimeError, "状态码 1"):
                    import_article(html, "Demo", {"figure": str(img)})
                self.assertEqual(field.inner_html(), "<p>Original</p>")
                response_code = 0
                result = import_article(html, "Demo", {"figure": str(img)})
                self.assertEqual(
                    (result["verified"], result["images"], result["uploaded"]),
                    (True, 2, 1),
                )
                self.assertGreater(ops.count("rich_chunk"), 3)
                self.assertEqual(len(uploads), 2)
                self.assertIn(img.read_bytes(), uploads[-1])
                self.assertEqual(
                    field.locator("img").evaluate_all("els=>els.map(e=>e.src)"),
                    [CDN, CDN],
                )
                self.assertEqual(field.locator("script,[onclick]").count(), 0)
                self.assertEqual(field.locator("h1").inner_text(), "Title")
                self.assertIn("Hello world", field.inner_text())
                self.assertNotIn("Outside", field.inner_text())

                call(
                    "rich_begin",
                    {
                        "id": "race",
                        "title": "Demo",
                        "size": len(
                            packet := json.dumps(
                                {"html": "<p>Replacement</p>", "images": {}}
                            )
                        ),
                    },
                )
                call("rich_chunk", {"id": "race", "offset": 0, "data": packet})
                call("rich_prepare", {"id": "race"})
                field.fill("User edit")
                with self.assertRaisesRegex(RuntimeError, "草稿有修改"):
                    call("rich_commit", {"id": "race"})
                self.assertEqual(field.inner_text(), "User edit")
                call("rich_discard", {"id": "race"})
                page.locator(".ProseMirror").evaluate(
                    """el => el.innerHTML = '<section style="display:flex"><p>First</p>'
                    + '<p><span leaf><br class="ProseMirror-trailingBreak"></span></p></section>'"""
                )
                call(
                    "rich_begin",
                    {"id": "template", "title": "Demo", "size": len(packet)},
                )
                call("rich_chunk", {"id": "template", "offset": 0, "data": packet})
                call("rich_prepare", {"id": "template"})
                operations = [
                    {"op": "clone", "path": [0], "first": 0, "end": 1},
                    {
                        "op": "text",
                        "path": [0, 1],
                        "index": 0,
                        "before": "First",
                        "value": "Second",
                    },
                    {"op": "fill_empty_leaf", "path": [0, 2, 0], "value": "Third"},
                ]
                with self.assertRaisesRegex(RuntimeError, "模板文字"):
                    call(
                        "rich_template_commit",
                        {
                            "id": "template",
                            "operations": [
                                operations[0],
                                {**operations[1], "before": "Changed"},
                            ],
                        },
                    )
                self.assertEqual(field.locator("p").count(), 2)
                call(
                    "rich_template_commit", {"id": "template", "operations": operations}
                )
                self.assertEqual(
                    field.locator("p").all_text_contents(), ["First", "Second", "Third"]
                )
                self.assertEqual(
                    field.locator("section").evaluate("e => e.style.display"), "flex"
                )
                call("rich_begin", {"id": "next", "title": "Demo", "size": 1})
            browser.close()

    def test_unicode_wire_chunks(self):
        html = "<p>" + "🚀中文" * 85000 + "</p>"
        chunks = []
        offset = 0

        def receive(op, payload):
            nonlocal offset
            if op == "rich_begin":
                self.assertLessEqual(payload["size"], len(html) * 2)
            if op == "rich_chunk":
                self.assertEqual(offset, payload["offset"])
                data = payload["data"]
                self.assertLessEqual(len(data.encode("utf-8")), 350000)
                offset += len(data.encode("utf-16-le")) // 2
                chunks.append(data)
            if op == "rich_prepare":
                self.assertGreater(len(chunks), 1)
                self.assertEqual(json.loads("".join(chunks))["html"], html)
                return {"uploads": 0}

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "article.html"
            path.write_text(html, encoding="utf-8")
            with patch("wechat_draft_editor.rich_import.command", side_effect=receive):
                import_article(path, "Demo")
