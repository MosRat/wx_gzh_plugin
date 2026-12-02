# 微信公众号草稿编辑助手（Edge 扩展与 MCP）

[![CI](https://github.com/MosRat/wx_gzh_plugin/actions/workflows/ci.yml/badge.svg)](https://github.com/MosRat/wx_gzh_plugin/actions/workflows/ci.yml)
[![PyPI](https://img.shields.io/pypi/v/wechat-draft-editor)](https://pypi.org/project/wechat-draft-editor/)
[![Release](https://img.shields.io/github/v/release/MosRat/wx_gzh_plugin)](https://github.com/MosRat/wx_gzh_plugin/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Platform: Windows / Edge](https://img.shields.io/badge/Platform-Windows%20%7C%20Edge-0078D4)

[English](README.md) | 简体中文 | [Agent 操作指南 (AGENTS.md)](AGENTS.md)

在 Microsoft Edge 保持微信公众号草稿编辑页打开的同时，让本地 AI Agent 读取、局部修改文章，或按手机/平板视口预览排版效果。扩展直接复用你已登录的编辑会话；保存草稿需要显式调用工具，最终发布仍完全留在微信后台界面中完成。

```text
AI Agent (MCP 客户端) ──stdio──▶ agent.py ──Windows 命名管道──▶ bridge.py (本机宿主) ──Native Messaging──▶ Edge 扩展 (mp.weixin.qq.com)
```

## 在 Windows 上安装

运行环境仅需要 **Windows**、**Microsoft Edge** 和 **[uv](https://docs.astral.sh/uv/getting-started/installation/)**。你**无需**单独安装或配置系统 Python——`uv` 会自动下载并托管所需的 Python 3.10+ 运行时。

### 1. 安装 `uv`

在 PowerShell 中任选一种方式安装 `uv`，安装完成后**重新打开 PowerShell 窗口**并运行 `uv --version` 验证生效：

```powershell
# 官方 PowerShell 一键安装（推荐）
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"

# 或通过 WinGet 安装
winget install --id=astral-sh.uv -e

# 或通过 Scoop 安装
scoop install main/uv
```

### 2. 加载 Edge 扩展

从 [GitHub 最新 Release](https://github.com/MosRat/wx_gzh_plugin/releases/latest) 下载 Edge 扩展 ZIP，解压到固定目录。在 `edge://extensions` 启用**开发人员模式**，点击**加载解压缩的扩展**，选择包含 `manifest.json` 的目录并复制扩展 ID。使用源码时，选择仓库的 `extension` 目录。

### 3. 安装本机宿主并接入 AI Agent

下面两种安装方式任选一种。注册本机宿主后，在 `mp.weixin.qq.com` 打开草稿并点击扩展图标。角标显示 **ON** 即表示已连接该标签页。

#### 方式一 · PyPI（推荐）

通过 `uv` 安装 [Python 包](https://pypi.org/project/wechat-draft-editor/) 并注册宿主。最后一行用于配置 Codex。

```powershell
uv tool install wechat-draft-editor
wechat-draft-editor install-host --extension-id (Read-Host '输入 Edge 显示的扩展 ID')
codex mcp add wechat-editor -- wechat-draft-editor serve
```

其他 stdio 客户端可使用命令 `wechat-draft-editor` 和参数 `serve`。如果客户端找不到命令，可使用 `(Get-Command wechat-draft-editor).Source` 返回的绝对路径。升级时运行 `uv tool upgrade wechat-draft-editor`，再运行一次 `install-host` 即可更新已注册的宿主副本。

#### 方式二 · MCP ZIP 或源码

从同一 Release 下载 MCP ZIP，解压到单独目录，也可以直接使用源码仓库。在包含 `install.ps1` 的目录打开 PowerShell 运行以下命令注册宿主（脚本会通过 `uv` 自动定位或下载 Python 3.10+）：

```powershell
.\install.ps1 -ExtensionId (Read-Host 'Paste the extension ID from Edge')
```

接着将 ZIP 或源码安装接入 AI Agent。使用 Codex 时，在包含 `agent.py` 的目录执行以下命令，然后开启新的 Codex 会话：

```powershell
codex mcp add wechat-editor -- uv run --locked --script "$PWD\agent.py"
```

使用其他 stdio MCP 客户端时，将命令设为 `uv` 并配置如下参数（请将示例路径替换为本机绝对路径，并保留解压后的完整 MCP 目录）。首次启动时，`uv` 会自动安装锁定的依赖：

```json
{
  "mcpServers": {
    "wechat-editor": {
      "command": "uv",
      "args": ["run", "--locked", "--script", "C:/Tools/wechat-editor/mcp/agent.py"]
    }
  }
}
```

### 4. 验证连接

建议先用一条只读指令测试：

> 读取当前已连接的草稿并告诉我标题。找到最后一条图片图注，看看它在 iPhone 13 竖屏下如何换行。

修改正文时，建议引用精确的原文片段与替换文本，并在保存前让 Agent 回读确认。局部替换要求原文在正文中唯一匹配，有助于保护周边图片与排版结构。

## 工具清单

| 场景 | MCP 工具与说明 |
| --- | --- |
| 检查草稿 | `mp_check_status` 返回当前连接标题；`mp_get_regions` 读取结构化字段与可写状态；`mp_get_draft` 额外返回正文 HTML。 |
| 编辑文本 | `mp_set_field` 修改可写的标题、作者或摘要；`mp_replace_passage` 局部替换唯一匹配文本（支持删为空）；`mp_write_body` 默认追加纯文本，`replace` 模式会替换全文（含图片）。 |
| 导入排版稿 | `mp_import_rich_article` 校验当前标题后，净化本地 HTML，通过编辑页会话上传引用的本地 PNG/JPEG 配图（`cid:` 或 `data:`），再替换正文。 |
| 调整支持的模板 | `mp_fit_banner` 调整背景图横幅标题内边距与字距；`mp_fit_caption` 按短语分组排布图注；`mp_align_credits` 对齐图文/排版署名分隔线。 |
| 检查实时编辑页 | `mp_get_layout` 返回段落框与图片加载统计；`mp_show_passage` 滚动到唯一匹配段落；`mp_visual_verify` 截取当前可见编辑页标签（含侧边栏，需保持该标签页处于前台）。 |
| 多设备视口预览 | `mp_device_preview` 在独立 Edge 进程中按 `iPhone 13`、`Pixel 7` 或 `iPad Mini` 重排草稿并截图（支持指定段落与横屏）。微信移动端实际字体度量和资源加载可能略有差异。 |
| 保存草稿 | `mp_save_draft` 点击编辑页“保存草稿”按钮，请在微信界面确认保存结果。 |

### 导入带图排版稿

调用 MCP 工具 `mp_import_rich_article(html_path, expected_title, images)`，或在包含此功能的版本中使用命令行：

```powershell
wechat-draft-editor import-html article.html --expected-title '当前草稿标题' --image figure1 figure1.png
```

在 HTML 中用 `<img src="cid:figure1">` 引用示例配图，MCP 的 `images` 参数对应 `{"figure1": "C:/papers/figure1.png"}`。也支持内嵌 PNG/JPEG 及已有微信图床图片。完整 HTML 含单个 `<article>` 时只导入其正文。导入会保留支持的文字格式、行内排版和图片顺序，移除脚本、事件属性和不支持的样式。文件路径相对于运行 MCP 的机器。

导入器将最多 24 MiB 的编码输入分片传输，通过编辑页登录态将每张不同的本地图片（每张最多 8 MiB）上传至当前公众号，再替换正文。上传依赖微信后台网页接口。图片上传失败或导入期间草稿有改动时会停止替换，已经上传的图片可能留在素材库。若写入后的回读核对失败，应先检查正文。成功后可检查预览，再单独保存草稿。更新 MCP 后需同时更新扩展并重新连接编辑页。

## 不通过 Agent 直接使用 CLI

CLI 支持通过 `--file` 传入 UTF-8 文本文件，或通过 `--payload` 传入 JSON 参数。

如果通过**方式一（PyPI）**安装，直接使用 `wechat-draft-editor bridge`：

```powershell
wechat-draft-editor bridge status
wechat-draft-editor bridge regions
wechat-draft-editor bridge append --file paragraph.txt
wechat-draft-editor bridge read
wechat-draft-editor bridge save
```

使用 `--payload` 的示例（PowerShell 7.3+ 标准原生传参）：

```powershell
wechat-draft-editor bridge layout --payload '{"offset":40}'
wechat-draft-editor bridge replace_passage --payload '{"oldText":"原片段","newText":""}'
wechat-draft-editor bridge fit_caption --payload '["第一段 ","第二段"]'
wechat-draft-editor bridge align_credits
```

如果通过**方式二（MCP ZIP 或源码）**运行，在该目录下通过 `uv` 调用 `bridge.py`：

```powershell
uv run --no-project --python ">=3.10" bridge.py status
uv run --no-project --python ">=3.10" bridge.py append --file paragraph.txt
uv run --no-project --python ">=3.10" bridge.py layout --payload '{"offset":40}'
```

执行 `wechat-draft-editor bridge --help`（或 `uv run --no-project --python ">=3.10" bridge.py --help`）查看全部浏览器操作命令，执行 `wechat-draft-editor import-html --help` 查看带图 HTML 导入选项。设备预览运行在 MCP Server 中，复用单个无头 Edge 进程并在每次截图后关闭独立浏览器上下文。

## 连接管理与升级

- **切换文章**：在新的编辑页标签点击扩展图标即可切换；在已连接标签页再次点击会断开连接。在同一浏览器会话中，扩展后台重启后会恢复绑定，本机宿主临时断开时最多自动重试五次。刷新后，只有编辑地址一致且含有效 appmsgid 的已保存草稿会自动恢复。新草稿刷新、地址变化、重启浏览器或重新加载扩展后，请重新点击连接。「…」表示正在恢复。操作中断时，请先回读草稿再决定是否重试。
- **ERR 角标**：鼠标悬停在扩展图标上可查看具体原因。如提示宿主注册错误，请使用 Edge 当前显示的扩展 ID 重新运行 `install-host` / `install.ps1`；如检测到多个编辑区，请先将光标点进文章正文再重新连接。
- **托管 Python 运行时**：安装脚本会解析并记录 `uv` 托管的基础 Python 解释器路径。如后续清理过 `uv` 的托管 Python 目录，请重新运行 `wechat-draft-editor install-host`（或 `.\install.ps1`）。
- **密钥轮换**：如怀疑本机认证密钥曾暴露，请先断开扩展连接，执行 `wechat-draft-editor install-host --extension-id <extension-id> --rotate-key`（ZIP/源码安装请执行 `.\install.ps1 -ExtensionId <extension-id> -RotateKey`）后重新连接。常规重装会保留原密钥。
- **版本升级**：PyPI 用户请执行 `uv tool upgrade wechat-draft-editor`，在 Edge 中重新加载新版扩展，重跑 `wechat-draft-editor install-host` 并重启 MCP 会话。ZIP 用户请将新版本文件解压覆盖到原目录，重新加载扩展，重跑 `.\install.ps1` 并重启 MCP 会话。保持解压目录不变有助于保留扩展 ID。涉及协议变更的升级说明请参见 [CHANGELOG.md](CHANGELOG.md)。

## 工作原理

MCP Server（`agent.py` / `wechat-draft-editor serve`）与 CLI 通过带认证的 Windows 命名管道发送请求。Edge 以 Native Messaging 宿主方式拉起 `bridge.py`，并仅允许安装脚本注册的单个扩展 ID 访问。宿主脚本、注册清单与随机认证密钥均保存在当前用户目录 `%LOCALAPPDATA%\WxDraftAgent` 下。

扩展将请求绑定到选中的标签页与文档 ID，并仅在浏览器内存态的 `chrome.storage.session` 中保存标签页 ID、文档 ID 和编辑页 URL 的 SHA-256 哈希用于会话内自动恢复；`extension/editor.js`、`extension/editor-support.js`、`extension/templates.js` 与 `extension/rich-import.js` 负责定位编辑区域、净化 HTML 导入内容并执行修改；`wechat_draft_editor/rich_import.py` 负责分片传输本地图文，`wechat_draft_editor/device_preview.py` 负责隔离视口预览渲染。

## 安全、隐私与免责声明

- **纯本地通信**：Edge 通过标准输入输出与本机宿主通信，MCP Server 通过带随机密钥认证的 Windows 命名管道连接该宿主；安装脚本会将 `%LOCALAPPDATA%\WxDraftAgent` 目录与 `key` 文件的 NTFS 权限收紧为仅当前 Windows 用户可访问。
- **会话恢复与权限边界**：扩展新增的 `storage` 权限仅用于内存态 `chrome.storage.session`，保存标签页 ID、文档 ID 和带类型前缀的编辑页 URL 哈希（SHA-256），不保存含登录态 token 的明文 URL 或草稿正文。
- **HTML 净化与同源上传**：`extension/rich-import.js` 在惰性 `<template>` 中解析本地 HTML，剔除脚本、事件属性和不支持的样式，仅放行 PNG/JPEG 图片与微信官方图床域名；本地图片上传在当前 `mp.weixin.qq.com` 编辑页内以 `credentials: "same-origin"` 与 `redirect: "error"` 执行。
- **隔离预览沙箱**：`wechat_draft_editor/device_preview.py` 在渲染前会对草稿 HTML 进行净化，启用严格 CSP（`default-src 'none'`），且仅放行 `mmbiz.qpic.cn` 与 `mmbiz.qlogo.cn` 的 HTTPS 图片请求并拦截重定向。
- **与 AI Agent 的数据边界**：本项目无任何遥测，也不连接作者服务器；但你通过 MCP 工具主动读取的正文、HTML 与截图会发送给你所配置的 MCP 客户端及底层大模型服务商。
- **超时写入提示**：写入操作若发生超时，编辑页可能已实际完成修改，重试前请先读取当前草稿确认。
- **非官方声明**：本项目为独立开源工具，与腾讯或微信官方无任何隶属、授权或背书关系。微信公众平台后台 DOM 结构变更可能需要同步更新扩展。

## 开发与贡献

欢迎提交 Issue 和 Pull Request。在 Windows 源码目录中使用 `uv` 安装锁定依赖并运行完整检查：

```powershell
$env:UV_DEFAULT_INDEX = 'https://pypi.org/simple'
uv lock --check --script agent.py
uv sync --locked
uv run --locked python tests/check_locks.py
uv run --locked ruff check .
uv run --locked ruff format --check .
node --test tests/worker.test.cjs
uv run --locked python -m unittest discover -s tests -v
```

浏览器测试依赖 Microsoft Edge，worker 测试需 Node 22 及以上版本。如果默认 `uv` 缓存目录不可写，可设置 `UV_CACHE_DIR` 指向有权限的用户目录。Windows CI 还会分别在 Windows PowerShell 与 PowerShell 7 下使用临时用户目录和临时注册表子树运行 `./tests/installer.ps1`。更新依赖时请保持 `agent.py` 的 PEP 723 声明与 `pyproject.toml` 一致，并同步更新 `agent.py.lock` 与 `uv.lock`。

### 提交信息规范

请使用 Conventional Commits 规范与祈使句主题，例如 `fix(bridge): discard expired replies` 或 `test(editor): cover caption wrapping`；发版准备使用 `chore(release): prepare vX.Y.Z`。若包含不兼容的协议变更，请在 commit body 和发布说明中明确标注。

### 发布版本

在 GitHub 上发布 Release 时，标签应与 Python 项目和扩展清单中的版本一致，例如 `v0.6.0`。工作流通过 Windows CI 后会构建并上传 wheel 与源码包到 PyPI，并将两个 ZIP 包和校验文件附到 GitHub Release。上传步骤从 GitHub Actions 的 `pypi` 环境读取 `UV_PUBLISH_TOKEN`。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
