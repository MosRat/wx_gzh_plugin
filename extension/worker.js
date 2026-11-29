let session;
const pendingEdits = new Set();
const editOps = new Set(["append", "replace", "replace_passage", "save", "set_title",
  "set_author", "set_summary", "fit_banner", "fit_caption", "align_credits"]);
let clicks = Promise.resolve();
let nextCaptureAt = 0;

function indicator(tabId, text, title) {
  return Promise.all([
    chrome.action.setBadgeText({tabId, text}),
    chrome.action.setTitle({tabId, title})
  ]).catch(() => {}); // The tab can close while its badge is being updated.
}

function end(connection, reason = "") {
  if (session !== connection) return;
  session = undefined;
  indicator(connection.tabId, reason ? "ERR" : "", reason || "连接公众号编辑页");
}

function disconnect() {
  const connection = session;
  if (!connection) return;
  end(connection);
  connection.host.disconnect();
}

async function capture(connection, target) {
  const {windowId} = await chrome.tabs.get(target.tabId);
  async function checkTarget() {
    const [active] = await chrome.tabs.query({windowId, active: true});
    if (session !== connection || active?.id !== target.tabId ||
        connection.documentId !== target.documentIds[0]) throw Error("请先显示已连接的公众号编辑页");
    await chrome.scripting.executeScript({target, func: () => true});
  }
  await chrome.scripting.executeScript({target, func: () => new Promise(resolve => {
    const timeout = setTimeout(resolve, 800);
    requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timeout); resolve(); }));
  })});
  for (const quality of [75, 45, 20]) {
    // Reserve slots across requests as Chromium limits captures per extension.
    const now = Date.now();
    const slot = Math.max(nextCaptureAt, now);
    nextCaptureAt = slot + 550;
    if (slot > now) await new Promise(resolve => setTimeout(resolve, slot - now));
    await checkTarget();
    const url = await chrome.tabs.captureVisibleTab(windowId, {format: "jpeg", quality});
    await checkTarget();
    const data = url.slice(url.indexOf(",") + 1);
    if (data.length <= 940000) return {data};
  }
  throw Error("截图超过本机消息限制，请缩小浏览器窗口");
}

function connect(tabId, documentId) {
  const host = chrome.runtime.connectNative("local.wechat.editor");
  session = {host, tabId, documentId};
  host.onDisconnect.addListener(() => {
    const reason = chrome.runtime.lastError?.message;
    if (session?.host === host) end(session, reason);
  });
  host.onMessage.addListener(async request => {
    const connection = session;
    if (connection?.host !== host) return;
    const target = {tabId: connection.tabId, documentIds: [connection.documentId]};
    const editing = editOps.has(request.op);
    const documentId = connection.documentId;
    if (editing && pendingEdits.has(documentId)) {
      host.postMessage({error: "正文操作尚未结束，请稍后重试", requestId: request.requestId});
      return;
    }
    if (editing) pendingEdits.add(documentId);
    let response;
    try {
      if (request.op === "screenshot") {
        response = {value: await capture(connection, target)};
      } else {
        const [reply] = await chrome.scripting.executeScript({
          target,
          func: async command => {
            try { return {value: await globalThis.wxDraftCommand(command)}; }
            catch (error) { return {error: error.message}; }
          },
          args: [request]
        });
        response = reply.result;
      }
    } catch (error) { response = {error: error.message}; }
    finally { if (editing) pendingEdits.delete(documentId); }
    if (session?.host !== host) return;
    if (session !== connection) response = {error: "编辑页已切换，请重新读取草稿"};
    host.postMessage({...response, requestId: request.requestId});
  });
}

async function selectTab(tab) {
  try {
    if (session?.tabId === tab.id) {
      disconnect();
      return;
    }
    if (!URL.canParse(tab.url) || new URL(tab.url).origin !== "https://mp.weixin.qq.com") throw Error("请打开公众号编辑页");
    const [target] = await chrome.scripting.executeScript({target: {tabId: tab.id}, files: ["editor-support.js", "templates.js", "editor.js"]});
    if (!target.result?.ready) throw Error(target.result?.error || "无法检查编辑页");
    if (session) {
      const previousTab = session.tabId;
      session = {host: session.host, tabId: tab.id, documentId: target.documentId};
      await indicator(previousTab, "", "连接公众号编辑页");
    } else {
      connect(tab.id, target.documentId);
    }
    if (session?.tabId === tab.id) await indicator(tab.id, "ON", "已连接公众号编辑页");
  } catch (error) {
    await indicator(tab.id, "ERR", error.message);
  }
}

chrome.action.onClicked.addListener(tab => { clicks = clicks.then(() => selectTab(tab)); });
chrome.tabs.onRemoved.addListener(id => { if (session?.tabId === id) disconnect(); });
chrome.tabs.onUpdated.addListener((id, change) => {
  if (session?.tabId === id && change.status === "loading") disconnect();
});
