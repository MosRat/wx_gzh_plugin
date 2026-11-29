# 公众号草稿编辑助手

在 Windows 上将已登录的 Edge 公众号图文编辑器连接到本地 MCP Agent。点击扩展图标选择草稿后，Agent 可以读取文章、局部改稿、检查排版和保存草稿。发表由用户在公众号页面操作。

## 安装

需要 Microsoft Edge、Python 3.10+ 和 uv。Python CLI 和本机宿主仅使用标准库。

1. 在 `edge://extensions` 开启开发人员模式，加载本仓库的 `extension` 目录，复制实际显示的扩展 ID。
2. 在项目目录的 PowerShell 运行以下命令。安装器为当前用户注册 Native Messaging 宿主，并在 `%LOCALAPPDATA%\WxDraftAgent` 生成管道认证密钥。

   ```powershell
   .\install.ps1 -ExtensionId '替换为实际扩展ID'
   ```

3. 在已登录的公众号后台打开图文编辑页，点击扩展图标。显示 ON 后，运行 `python bridge.py status` 和 `python bridge.py read` 核对文章。切换草稿时在新页点击图标；刷新页面后重新连接。
4. 在项目目录注册 Codex MCP。其他 stdio MCP 客户端使用相同的命令和参数，脚本路径填写绝对路径。

   ```powershell
   codex mcp add wechat-editor -- uv run --locked --script "$PWD\agent.py"
   ```

重新启动 MCP 会话即可发现工具。更新宿主后重新运行安装器；更新扩展后在 Edge 扩展管理页重新加载。

## Agent 接口

| 用途 | MCP 工具 |
| --- | --- |
| 探活、读取文章 HTML、读取结构化字段和可写状态 | `mp_check_status`、`mp_get_draft`、`mp_get_regions` |
| 修改标题、作者或摘要，追加或替换正文，替换唯一匹配的原文 | `mp_set_field`、`mp_write_body`、`mp_replace_passage` |
| 对受支持的横幅、图注和署名模板调整排版 | `mp_fit_banner`、`mp_fit_caption`、`mp_align_credits` |
| 读取布局、定位段落、获取编辑页当前视口 JPEG | `mp_get_layout`、`mp_show_passage`、`mp_visual_verify` |
| 在独立 Edge 进程中按手机或平板视口重排文章副本 | `mp_device_preview` |
| 点击编辑页的保存草稿按钮 | `mp_save_draft` |

正文默认追加，整篇替换会覆盖旧正文与配图。保存工具返回按钮点击结果，后台保存状态以编辑页提示为准。桌面截图需要目标标签页处于选中状态；设备预览支持 iPhone 13、Pixel 7 和 iPad Mini 的横屏与竖屏，微信真机上的字体和素材加载可能不同。

## 代码与验证

`agent.py` 提供 stdio MCP；`bridge.py` 连接带密钥认证的 Windows 命名管道，并实现浏览器 Native Messaging 帧协议；`extension/worker.js` 绑定标签页和文档；`extension/editor.js` 适配编辑器 DOM；`device_preview.py` 渲染设备预览。命令行选项见 `python bridge.py --help`。

CI 在 Windows 上检查 Python 格式与静态规则、JavaScript 语法和扩展清单，并通过临时密钥、合成页面测试本机协议、MCP 工具发现和编辑区定位。真实草稿、登录态、截图及本地联调文件保留在工作区外或 Git 忽略范围内。

发布版本使用 `vX.Y.Z` Git 标签，与 `extension/manifest.json` 的版本一致。Python 运行依赖来自 PEP 723 脚本声明及 `agent.py.lock`；修改依赖后运行 `uv lock --script agent.py --default-index https://pypi.org/simple`。
