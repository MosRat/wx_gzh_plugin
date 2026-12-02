from asyncio import to_thread
from base64 import b64decode
from typing import Literal

from mcp.server.fastmcp import Context, FastMCP
from mcp.server.fastmcp.utilities.types import Image

from .bridge import command
from .device_preview import preview_lifespan

INSTRUCTIONS = (
    "编辑微信公众号草稿前，先调用 mp_check_status 或 mp_get_regions 核对当前文章标题及各字段 writable 状态。"
    "局部改字或删字优先使用 mp_replace_passage（支持 new_text 为空字符串删除），避免用 mp_write_body(mode='replace') 覆盖带图排版正文；"
    "整篇带图排版替换请使用 mp_import_rich_article 并提供准确标题。"
    "写入操作超时或提示页面重载/切换后，务必先回读草稿再决定是否重试。"
    "修改验证无误后再显式调用 mp_save_draft，发布留在微信后台界面完成。"
)

server = FastMCP("wechat-editor", instructions=INSTRUCTIONS, lifespan=preview_lifespan)


@server.tool()
def mp_check_status() -> dict:
    """检查已连接的编辑页。"""
    return command("status")


@server.tool()
def mp_get_draft() -> dict:
    """读取当前图文的标题、正文和 HTML。"""
    return command("read")


@server.tool()
def mp_get_regions() -> dict:
    """结构化读取当前图文的 title、author、summary、body 及各字段可写状态。"""
    return command("regions")


@server.tool()
def mp_set_field(field: Literal["title", "author", "summary"], text: str) -> dict:
    """设置当前图文的一项元数据并回读；先用 mp_get_regions 检查 writable。"""
    return command(f"set_{field}", text)


@server.tool()
def mp_write_body(text: str, mode: Literal["append", "replace"] = "append") -> dict:
    """写入分段纯文本。append 追加；replace 会清空原有图片和排版并替换全文（保留图片请改用 mp_replace_passage 或 mp_import_rich_article）。"""
    return command(mode, text)


@server.tool()
def mp_get_layout(offset: int = 0) -> dict:
    """读取浏览器布局、图片加载统计和最多 40 个段落框（编辑器视口 CSS 像素）。"""
    return command("layout", {"offset": offset})


@server.tool()
def mp_show_passage(text: str) -> dict:
    """将包含指定唯一文字的段落滚动到视口中，供截图查看。"""
    return command("show_passage", text)


@server.tool()
def mp_visual_verify() -> Image:
    """返回已连接编辑页的当前可见画面（JPEG）。请在对应窗口显示该标签页。"""
    return Image(
        data=b64decode(command("screenshot")["data"], validate=True), format="jpeg"
    )


@server.tool()
async def mp_device_preview(
    ctx: Context,
    device: Literal["iPhone 13", "Pixel 7", "iPad Mini"] = "iPhone 13",
    passage: str = "",
    landscape: bool = False,
) -> Image:
    """按设备视口在独立 Edge 中重排草稿正文并返回 JPEG。可指定唯一段落和横屏。"""
    draft = await to_thread(command, "read")
    data = await ctx.request_context.lifespan_context.render(
        draft, device, passage, landscape
    )
    return Image(data=data, format="jpeg")


@server.tool()
def mp_align_credits() -> dict:
    """在包含图文和排版两行的署名区域对齐分隔线。"""
    return command("align_credits")


@server.tool()
def mp_fit_caption(phrases: list[str]) -> dict:
    """按短语排列图注。各段拼接后必须与已有图注完全匹配。"""
    if not phrases or not all(phrases):
        raise ValueError("需要非空图注短语")
    return command("fit_caption", phrases)


@server.tool()
def mp_fit_banner(title: str) -> dict:
    """对唯一匹配的背景图横幅标题设置左右内边距 8px、字距 0px。"""
    return command("fit_banner", title)


@server.tool()
def mp_replace_passage(old_text: str, new_text: str) -> dict:
    """局部替换唯一匹配的可见正文文字（new_text 为空字符串时删除该段，保留周边图片和格式），并核对写入结果。"""
    return command("replace_passage", {"oldText": old_text, "newText": new_text})


@server.tool()
def mp_save_draft() -> dict:
    """点击当前编辑页的保存草稿按钮。返回值表示点击已执行。"""
    return command("save")


@server.tool()
def mp_import_rich_article(
    html_path: str, expected_title: str, images: dict[str, str] | None = None
) -> dict:
    """用本地 HTML 替换目标正文。必须提供当前标题。images 将 cid:name 对应到本地 PNG/JPEG，也支持内嵌图片。一篇文档含 article 时仅取其正文。成功后另行保存草稿。"""
    from .rich_import import import_article

    return import_article(html_path, expected_title, images)


if __name__ == "__main__":
    server.run()
