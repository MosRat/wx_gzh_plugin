"""Render a read-only copy of the article in a separate Edge device viewport."""

import asyncio
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

from playwright.async_api import Error as PlaywrightError
from playwright.async_api import async_playwright

SHELL = """<!doctype html><meta charset=utf-8>
<meta name=viewport content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: https://mmbiz.qpic.cn https://mmbiz.qlogo.cn; base-uri 'none'; form-action 'none'">
<style>*{box-sizing:border-box}body{margin:0;font:16px/1.6 sans-serif;color:#222}
main{max-width:677px;margin:auto;padding:16px}h1{font-size:22px;line-height:1.4}
article{overflow-wrap:break-word}img{max-width:100%;height:auto}p{margin:0}</style>
<main><h1></h1><article></article></main>"""

MOUNT = """draft => {
  document.querySelector('h1').textContent = draft.title || '';
  const template = document.createElement('template');
  template.innerHTML = draft.html;
  const allowed = new Set('section div span p strong b em i u s a img br hr h1 h2 h3 h4 h5 h6 blockquote ul ol li table thead tbody tr td th pre code figure figcaption sub sup svg foreignObject'.split(' '));
  for (const el of [...template.content.querySelectorAll('*')].reverse()) {
    if (el.matches('img.ProseMirror-separator, br.ProseMirror-trailingBreak')) {
      el.remove();
      continue;
    }
    if (!allowed.has(el.localName)) {
      if (['script','style','iframe','template','object'].includes(el.localName)) el.remove();
      else el.replaceWith(...el.childNodes);
      continue;
    }
    const src = el.getAttribute('data-src') || el.getAttribute('src');
    for (const attr of [...el.attributes]) {
      const geometry = el.namespaceURI === 'http://www.w3.org/2000/svg' &&
        ['viewBox','x','y','preserveAspectRatio'].includes(attr.name);
      if (!geometry && !['style','width','height','alt','rowspan','colspan'].includes(attr.name)) el.removeAttribute(attr.name);
    }
    if (el.localName === 'img' && src) el.src = src.startsWith('//') ? 'https:' + src : src;
  }
  document.querySelector('article').append(template.content);
}"""


async def images_only(route):
    url = urlsplit(route.request.url)
    if (
        route.request.resource_type != "image"
        or url.scheme != "https"
        or url.hostname not in {"mmbiz.qpic.cn", "mmbiz.qlogo.cn"}
    ):
        await route.abort()
        return
    # Route redirects are not re-intercepted by Playwright.
    try:
        response = await route.fetch(max_redirects=0, timeout=5000)
    except PlaywrightError:
        await route.abort()
        return
    try:
        if 300 <= response.status < 400:
            await route.abort()
        else:
            await route.fulfill(response=response)
    finally:
        await response.dispose()


class PreviewRenderer:
    """Share one browser process; each call owns a fresh, disposable context."""

    def __init__(self):
        self.lock = asyncio.Lock()
        self.pw = None
        self.browser = None

    async def close(self):
        async with self.lock:
            browser, self.browser = self.browser, None
            pw, self.pw = self.pw, None
            try:
                if browser:
                    await browser.close()
            finally:
                if pw:
                    await pw.stop()

    async def render(self, draft, device, passage, landscape):
        if not isinstance(draft, dict) or not isinstance(draft.get("html"), str):
            raise ValueError("草稿缺少 HTML 正文")
        async with self.lock:
            if not self.pw:
                self.pw = await async_playwright().start()
            name = device + (" landscape" if landscape else "")
            if name not in self.pw.devices:
                raise ValueError(f"没有此设备预设：{name}")
            profile = dict(self.pw.devices[name])
            profile.pop("default_browser_type", None)
            if not self.browser or not self.browser.is_connected():
                self.browser = await self.pw.chromium.launch(channel="msedge")
            context = await self.browser.new_context(**profile, service_workers="block")
            try:
                page = await context.new_page()
                await page.route("**/*", images_only)
                await page.set_content(SHELL)
                await page.evaluate(
                    MOUNT, {"title": draft.get("title"), "html": draft["html"]}
                )
                await page.evaluate("""() => Promise.race([
                  Promise.allSettled([...document.images].map(img => img.decode())),
                  new Promise(resolve => setTimeout(resolve, 6000))
                ])""")
                if passage:
                    matches = page.locator(
                        "article :is(p,h1,h2,h3,h4,h5,h6):visible"
                    ).filter(has_text=passage)
                    if await matches.count() != 1:
                        raise ValueError("请提供能唯一匹配可见段落或小标题的文字")
                    await matches.evaluate(
                        "el => el.scrollIntoView({block:'center',behavior:'instant'})"
                    )
                return await page.screenshot(
                    type="jpeg", quality=85, scale="css", animations="disabled"
                )
            finally:
                await context.close()


@asynccontextmanager
async def preview_lifespan(server):
    renderer = PreviewRenderer()
    try:
        yield renderer
    finally:
        await renderer.close()
