"""Check preview isolation with synthetic markup and request objects."""

import base64
import unittest
from unittest.mock import AsyncMock, Mock, patch

from wechat_draft_editor.agent import server
from wechat_draft_editor.device_preview import (
    MOUNT,
    SHELL,
    PreviewRenderer,
    images_only,
)


class PreviewTests(unittest.IsolatedAsyncioTestCase):
    async def test_browser_reuse_and_sanitized_svg(self):
        renderer = PreviewRenderer()
        self.addAsyncCleanup(renderer.close)
        with self.assertRaisesRegex(ValueError, "HTML"):
            await renderer.render({}, "Pixel 7", "", False)
        draft = {"title": "Demo", "html": "<p>One paragraph</p>"}
        first = await renderer.render(draft, "Pixel 7", "paragraph", False)
        browser = renderer.browser
        second = await renderer.render(draft, "iPhone 13", "", True)
        self.assertIs(renderer.browser, browser)
        self.assertEqual(browser.contexts, [])
        for jpeg in (first, second):
            self.assertTrue(jpeg.startswith(bytes.fromhex("ffd8")))
        with patch(
            "wechat_draft_editor.agent.command",
            return_value={"data": base64.b64encode(first).decode("ascii")},
        ):
            content = await server.call_tool("mp_visual_verify", {})
            self.assertEqual(content[0].mimeType, "image/jpeg")
            self.assertEqual(base64.b64decode(content[0].data, validate=True), first)
        page = await browser.new_page()
        await page.set_content(SHELL)
        await page.evaluate(
            MOUNT,
            {
                "html": "<svg><foreignObject><p onclick='unused()'>Label</p></foreignObject></svg><script>unused()</script>"
            },
        )
        self.assertEqual(
            await page.locator("article svg foreignObject p").inner_text(), "Label"
        )
        self.assertEqual(
            await page.locator("article script, article [onclick]").count(), 0
        )
        self.assertIn(
            "default-src 'none'",
            await page.locator("meta[http-equiv]").get_attribute("content"),
        )
        await page.close()
        await renderer.close()
        self.assertIsNone(renderer.browser)
        self.assertIsNone(renderer.pw)

    async def test_image_filter_and_redirects(self):
        for url, kind, code, expected in [
            ("https://example.org/image", "image", 200, "abort"),
            ("https://mmbiz.qpic.cn/image", "script", 200, "abort"),
            ("https://mmbiz.qpic.cn/image", "image", 302, "abort"),
            ("https://mmbiz.qpic.cn/image", "image", 200, "fulfill"),
        ]:
            with self.subTest(url=url, kind=kind, code=code):
                route = AsyncMock()
                route.request = Mock(url=url, resource_type=kind)
                route.fetch.return_value.status = code
                await images_only(route)
                getattr(route, expected).assert_awaited_once()
                if route.fetch.await_count:
                    route.fetch.assert_awaited_once_with(max_redirects=0, timeout=5000)
