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

// Browser-session storage survives MV3 worker suspension. Never persist the URL
// (editor URLs may contain authentication data), host port or article contents.
let binding;
let retryTimer;
let failures = 0;
let generation = 0;
const files = ["editor-support.js", "templates.js", "rich-import.js", "editor.js"];

function enqueue(task) {
  clicks = clicks.then(task).catch(error => {
    if (binding) return indicator(binding.tabId, "ERR", error.message);
  });
  return clicks;
}

async function draftKey(href = location.href) {
  const url = new URL(href);
  const ids = url.searchParams.getAll("appmsgid");
  if (url.origin !== "https://mp.weixin.qq.com") throw Error("请打开公众号编辑页");
  const stable = ids.length === 1 && /^[1-9]\d*$/.test(ids[0]);
  // Keep article selectors, route, account context and fragment in the identity.
  url.searchParams.sort();
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(url.href));
  return (stable ? "draft:" : "page:") + Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
}

async function inspect(tabId) {
  const [result] = await chrome.scripting.executeScript({target: {tabId}, files});
  if (!result?.result?.ready) throw Error(result?.result?.error || "等待正文加载");
  const target = {tabId, documentIds: [result.documentId]};
  const [identity] = await chrome.scripting.executeScript({target, func: draftKey});
  return {tabId, documentId: result.documentId, key: identity.result};
}

async function detach(reason = "") {
  generation++;
  clearTimeout(retryTimer);
  const previous = binding;
  binding = undefined;
  const old = session;
  session = undefined;
  old?.host.disconnect();
  failures = 0;
  await chrome.storage.session.remove("draftBinding");
  if (previous) await indicator(previous.tabId, reason ? "ERR" : "", reason || "连接公众号编辑页");
}

function suspend() {
  generation++;
  clearTimeout(retryTimer);
  if (session) session = {...session, documentId: null};
}

function retry(reason) {
  const saved = binding;
  if (!saved) return;
  clearTimeout(retryTimer);
  if (++failures > 5) return detach(reason + "；自动重连结束，请点击图标连接");
  const turn = generation;
  indicator(saved.tabId, "…", reason + "；正在重连");
  retryTimer = setTimeout(() => enqueue(() => {
    if (binding === saved && generation === turn) return restore();
  }), Math.min(500 * 2 ** (failures - 1), 8000));
}

async function restore() {
  const saved = binding;
  if (!saved) return;
  const turn = generation;
  try {
    const tab = await chrome.tabs.get(saved.tabId);
    if (turn !== generation) return;
    if (!URL.canParse(tab.url) || new URL(tab.url).origin !== "https://mp.weixin.qq.com" ||
        (saved.key && await draftKey(tab.url) !== saved.key))
      return detach("页面地址或草稿身份已改变，请重新选择");
    if (tab.status === "loading") return; // onUpdated(complete) resumes this binding.
    const next = await inspect(saved.tabId);
    if (turn !== generation || binding !== saved) return;
    if (next.key !== saved.key || (!saved.key.startsWith("draft:") && next.documentId !== saved.documentId))
      return detach("无法确认仍是同一篇草稿，请重新选择");
    await activate(next);
  } catch (error) {
    if (turn === generation && binding === saved) await retry(error.message);
  }
}

async function activate(next) {
  clearTimeout(retryTimer);
  binding = next;
  const turn = generation;
  await chrome.storage.session.set({draftBinding: next});
  if (generation !== turn) return;
  if (session) session = {...session, tabId: next.tabId, documentId: next.documentId};
  else connect(next.tabId, next.documentId);
  await indicator(next.tabId, "ON", "已连接公众号编辑页");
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

// Runs in the selected editor document. Login context stays in this world.
async function uploadArticleImage(data) {
  try {
    if (location.origin !== "https://mp.weixin.qq.com") throw Error("请连接公众号后台");
    const [header, encoded] = data.split(",");
    const type = header === "data:image/png;base64" ? "image/png" : "image/jpeg";
    const blob = new Blob([Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0))], {type});
    const stamp = Date.now().toString();
    const name = "article-" + stamp + (type === "image/png" ? ".png" : ".jpg");
    const form = new FormData();
    for (const [key, value] of Object.entries({type, id: stamp, name, size: String(blob.size),
      lastModifiedDate: new Date().toString()})) form.append(key, value);
    form.append("file", blob, name);
    const ctx = window.wx?.data || {};
    const token = new URL(location.href).searchParams.get("token") || ctx.t;
    if (!token) throw Error("请在已登录的公众号图文编辑页上传图片");
    const params = new URLSearchParams({action: "upload_material", f: "json", scene: "8",
      writetype: "doublewrite", groupid: "1", token, lang: "zh_CN", seq: stamp});
    for (const [key, value] of Object.entries({ticket: ctx.ticket, ticket_id: ctx.user_name, svr_time: ctx.time}))
      if (value) params.set(key, value);
    const response = await fetch("/cgi-bin/filetransfer?" + params, {method: "POST", body: form,
      credentials: "same-origin", redirect: "error", signal: AbortSignal.timeout(11000)});
    if (!response.ok) throw Error("微信图片上传失败 HTTP " + response.status);
    const result = await response.json();
    if (result.base_resp?.ret !== 0 || !result.cdn_url)
      throw Error("微信未返回图片地址，状态码 " + (result.base_resp?.ret ?? "未知"));
    return {url: result.cdn_url};
  } catch (error) {
    return {error: error.message};
  }
}

async function editorCommand(target, request) {
  const [reply] = await chrome.scripting.executeScript({target,
    func: async command => {
      try { return {value: await globalThis.wxDraftCommand(command)}; }
      catch (error) { return {error: error.message}; }
    }, args: [request]});
  if (!reply?.result) throw Error("编辑页未响应");
  if (reply.result.error) throw Error(reply.result.error);
  return reply.result.value;
}

function connect(tabId, documentId) {
  const host = chrome.runtime.connectNative("local.wechat.editor");
  session = {host, tabId, documentId};
  host.onDisconnect.addListener(() => {
    const reason = chrome.runtime.lastError?.message;
    if (session?.host !== host) return;
    session = undefined;
    enqueue(() => { if (!session && binding) return retry(reason || "本机宿主已断开"); });
  });
  host.onMessage.addListener(async request => {
    const connection = session;
    if (connection?.host !== host) return;
    failures = 0;
    if (!connection.documentId) {
      host.postMessage({error: "编辑页重新加载中，请稍后重新读取草稿", requestId: request.requestId});
      return;
    }
    const target = {tabId: connection.tabId, documentIds: [connection.documentId]};
    const editing = editOps.has(request.op) || request.op.startsWith("rich_");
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
      } else if (request.op === "rich_upload") {
        const image = await editorCommand(target, {op: "rich_image", text: request.text});
        if (session !== connection) throw Error("编辑页已切换");
        const [upload] = await chrome.scripting.executeScript({
          target, world: "MAIN", func: uploadArticleImage, args: [image]
        });
        if (session !== connection) throw Error("编辑页已切换");
        if (upload?.result?.error) throw Error(upload.result.error);
        if (!upload?.result?.url) throw Error("图片上传未返回结果");
        response = {value: await editorCommand(target, {op: "rich_uploaded",
          text: {...request.text, url: upload.result.url}})};
      } else {
        response = {value: await editorCommand(target, request)};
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
    if (binding?.tabId === tab.id) {
      await detach();
      return;
    }
    if (!URL.canParse(tab.url) || new URL(tab.url).origin !== "https://mp.weixin.qq.com") throw Error("请打开公众号编辑页");
    const next = await inspect(tab.id);
    const previous = binding;
    generation++;
    failures = 0;
    await activate(next);
    if (previous) await indicator(previous.tabId, "", "连接公众号编辑页");
  } catch (error) {
    await indicator(tab.id, "ERR", error.message);
  }
}

enqueue(async () => {
  binding = (await chrome.storage.session.get("draftBinding")).draftBinding;
  if (binding) await restore();
});
chrome.action.onClicked.addListener(tab => enqueue(() => selectTab(tab)));
chrome.tabs.onRemoved.addListener(id => enqueue(() => {
  if (binding?.tabId === id) return detach();
}));
chrome.tabs.onUpdated.addListener((id, change) => {
  if (binding?.tabId !== id) return;
  if (change.status === "loading" || change.url) {
    suspend();
    indicator(id, "…", "等待重新确认草稿");
  }
  if (change.status === "complete" || change.url) enqueue(() => {
    if (binding?.tabId === id) return restore();
  });
});
