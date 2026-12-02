# Changelog

## v0.7.0

- Add `mp_import_rich_article` MCP tool and `wechat-draft-editor import-html` CLI command to import sanitized local HTML articles with local PNG/JPEG (`cid:` or `data:`) and WeChat CDN images in bounded UTF-8 chunks.
- Persist the bound tab identity in `chrome.storage.session` (tab ID, document ID and a prefixed SHA-256 hash of the editor URL) so MV3 worker restarts and temporary host disconnects recover automatically (up to five retries), and saved drafts with a numeric `appmsgid` rebind after refresh when the editor URL still matches.
- Migrate installation, CLI usage (`wechat-draft-editor bridge`), tests, and CI workflows to `uv` so standalone system Python is no longer required.
- Add MCP server-level `instructions`, clarify tool docstrings, and add `AGENTS.md` (included in the MCP release ZIP).

## v0.6.0

- Add an installable Windows MCP package with `serve` and `install-host` commands. The ZIP and script entry points remain available.
- Build and test the wheel in CI. Publishing a matching GitHub Release uploads the Python distributions to PyPI and attaches the extension and MCP ZIP files.

## v0.5.1

- Slow native requests can time out independently. Concurrent edits to the same document receive a busy response. Switching editor tabs invalidates pending replies.
- Passage replacement recognizes paragraph and line breaks, and editor selection follows focus across nested frames.
- The Windows installer uses the base Python interpreter and accepts `-RotateKey` for explicit credential rotation. Reload the extension and reinstall the host to pick up both updates.
- Preview shutdown waits for rendering to finish. CI checks shared dependency pins and exercises the updated installer, bridge, editor and screenshot paths.

## v0.5.0

**Upgrade the Edge extension and Windows native host together.** Native messages now carry request IDs. Disconnect the editor, extract both ZIP packages, rerun the native host installer with your extension ID, reload the extension, then restart the MCP client and reconnect.

- The native host reads fragmented frames, rejects oversized requests, and discards late replies. A timed-out write may have reached the editor; read the draft before retrying.
- The installer sets explicit permissions on the host directory and key, checks for Python 3.10+, and supports Windows PowerShell 5.1 and PowerShell 7.
- Passage replacement supports deletion and handles whitespace across text nodes. Editor tools verify changes after layout updates. High-resolution screenshots retry at lower JPEG quality.
- Device previews share a browser process and use a fresh context per request. Preview image requests enforce the HTTPS host allowlist and reject redirects.
- The CLI accepts structured operation arguments through `--payload`. A locked development environment and additional Windows CI tests cover messaging, installation, editing and preview behavior.

## v0.4.1

First packaged release of the Edge extension and local MCP server, with an English installation guide.
