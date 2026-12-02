# Agent Guide: WeChat Draft Editor MCP

This guide is written for AI agents operating the `wechat-editor` MCP server (`wechat-draft-editor serve` or `uv run --locked --script agent.py`) against a live Microsoft Edge session on `mp.weixin.qq.com`.

## 1. Mandatory Pre-Flight Rules

1. **Always inspect before writing:** Call `mp_check_status` or `mp_get_regions` first to verify which article is connected and which metadata fields have `writable: true`.
2. **Never assume a silent failure did not apply:** If a write tool times out or reports that the tab is reloading (`…` badge), **read the draft (`mp_get_regions` or `mp_get_draft`) before retrying** so you do not duplicate or corrupt edits.
3. **Explicit save only:** `mp_save_draft` clicks WeChat's save-draft button. Do not save until edits are verified (and confirmed by the user when making major changes). Publishing stays in the WeChat UI.

## 2. Tool Selection Matrix

| Goal | Tool | Key Rules & Constraints |
| --- | --- | --- |
| Verify connection & title | `mp_check_status` | Fast check; returns `ready` and `title`. |
| Read metadata + body + write flags | `mp_get_regions` | Check `fields.<name>.writable` before calling `mp_set_field`. |
| Read full text + HTML | `mp_get_draft` | Use when inspecting markup, templates, or images. |
| Edit title / author / summary | `mp_set_field(field, text)` | `field` is `"title"`, `"author"`, or `"summary"`. `title`/`author` are single-line only. |
| Targeted text edit or deletion | `mp_replace_passage(old_text, new_text)` | **Default choice for body edits.** Requires a unique match in visible text. Pass `new_text=""` to delete. Preserves surrounding images and formatting. |
| Append plain text | `mp_write_body(text, mode="append")` | Appends plain paragraphs. **Avoid `mode="replace"`** on articles with images or formatting—it wipes the entire body. |
| Replace body with formatted HTML + images | `mp_import_rich_article(html_path, expected_title, images)` | `expected_title` must exactly match the connected draft title. Supports single `<article>` extraction, `<img src="cid:name">` mapped via `images={name: local_path}`, inline PNG/JPEG `data:` URLs, and WeChat CDN URLs. Limits: **24 MiB** encoded payload total, **8 MiB** per image. |
| Adjust supported templates | `mp_fit_banner(title)`<br>`mp_fit_caption(phrases)`<br>`mp_align_credits()` | Only use when the draft matches the expected template structure; `phrases` joined must equal the existing caption text. |
| Inspect layout & image health | `mp_get_layout(offset=0)` | Returns up to 40 visible paragraph rects per call plus `imageCount`, `imagesPending`, `imagesWithoutPixels`. |
| Visual verification (live tab) | `mp_show_passage(text)` → `mp_visual_verify()` | Keep the connected Edge tab active in its window. |
| Mobile / tablet reflow preview | `mp_device_preview(device, passage="", landscape=False)` | `device`: `"iPhone 13"`, `"Pixel 7"`, or `"iPad Mini"`. Renders a sanitized copy in an isolated headless Edge context. |
| Save draft | `mp_save_draft()` | Clicks save; ask the user to confirm persistence in WeChat if critical. |

## 3. Recommended Workflows

### A. Local Paragraph Edit
1. Call `mp_get_regions` to confirm the article title and locate the exact passage.
2. Call `mp_replace_passage(old_text, new_text)` using a uniquely matching excerpt.
3. Read back or call `mp_device_preview(device="iPhone 13", passage=...)` if layout/wrapping matters.
4. Call `mp_save_draft` once verified.

### B. Importing a Formatted HTML Article with Local Images
1. Ensure local files exist on the machine running the MCP server:
   - HTML file (UTF-8; wrap body in a single `<article>` if it is a full HTML document).
   - Local images as **PNG or JPEG** (each ≤ 8 MiB), referenced as `<img src="cid:figure1">` and passed in `images={"figure1": "C:/path/to/figure1.png"}`.
   - Keep formatting to standard inline styles; `<script>`, `<style>`, `<iframe>`, event attributes, and `url()`/`var()` CSS values are stripped.
2. Call `mp_check_status` to get the exact `title`.
3. Call `mp_import_rich_article(html_path, expected_title=title, images=...)`.
4. Verify with `mp_get_layout` (check `imagesWithoutPixels == 0`) and `mp_device_preview` before calling `mp_save_draft`.

## 4. Error & Recovery Handling

- **`"目标标题不一致..."` (`mp_import_rich_article`)**: Re-read `mp_check_status` to verify the user has the right draft connected.
- **`"编辑页重新加载中..."` / `"编辑页已切换..."` / `…` badge**: Wait briefly for automatic recovery (saved drafts with a numeric `appmsgid` rebind on refresh; new unsaved drafts require the user to click the extension icon), then re-read the draft before retrying.
- **`"正文操作尚未结束，请稍后重试"`**: A previous mutating operation is still in flight; do not send parallel writes to the same document.
- **Image upload failure during `mp_import_rich_article`**: The existing draft body is untouched, but images uploaded prior to the failure may remain in the account's media library. Report the exact HTTP/WeChat error code returned by the tool.
- **Readback verification failure after `rich_commit`**: The editor DOM was already modified; inspect the draft with `mp_get_draft` / `mp_visual_verify` before taking further action.
