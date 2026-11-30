# /// script
# requires-python = ">=3.10"
# dependencies = ["mcp>=1.12,<2", "playwright>=1.50,<2"]
# ///
from wechat_draft_editor.agent import server

if __name__ == "__main__":
    server.run()
