# Changelog

## v0.5.0

**Upgrade the Edge extension and Windows native host together.** Native messages now carry request IDs. Disconnect the editor, extract both ZIP packages, rerun the native host installer with your extension ID, reload the extension, then restart the MCP client and reconnect.

- The native host reads fragmented frames, rejects oversized requests, and discards late replies. A timed-out write may have reached the editor; read the draft before retrying.
- The installer sets explicit permissions on the host directory and key, checks for Python 3.10+, and supports Windows PowerShell 5.1 and PowerShell 7.
- Passage replacement supports deletion and handles whitespace across text nodes. Editor tools verify changes after layout updates. High-resolution screenshots retry at lower JPEG quality.
- Device previews share a browser process and use a fresh context per request. Preview image requests enforce the HTTPS host allowlist and reject redirects.
- The CLI accepts structured operation arguments through `--payload`. A locked development environment and additional Windows CI tests cover messaging, installation, editing and preview behavior.

## v0.4.1

First packaged release of the Edge extension and local MCP server, with an English installation guide.
