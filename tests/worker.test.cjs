const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require.resolve("../extension/worker.js"), "utf8");

function event() {
  return {addListener(fn) { this.fire = fn; }};
}

function setup(state = {}) {
  const page = {url:"https://mp.weixin.qq.com/editor?appmsgid=123", documentId:"doc", status:"complete"};
  const badges = [], timers = new Map();
  let ports = 0;
  const qualities = [], replies = [], titles = [];
  const port = {disconnect() { this.onDisconnect.fire(); }, onMessage: event(), onDisconnect: event(), postMessage: m => replies.push(m)};
  const chrome = {
    action: {onClicked: event(), setBadgeText: async o => badges.push(o.text), setTitle: async o => titles.push(o.title)},
    storage: {session: {get:async () => state, set:async v => Object.assign(state,v),
      remove:async k => { delete state[k]; }}},
    runtime: {connectNative: () => { ports++; return port; }},
    tabs: {onRemoved: event(), onUpdated: event(), get: async () => ({windowId: 1,...page}),
      query: async () => [{id: 9}], captureVisibleTab: async (_, {quality}) => {
        qualities.push(quality);
        return "data:image/jpeg;base64," + (quality !== 20 ? "a".repeat(950000) : "ok");
      }},
    scripting: {executeScript: async o => [{documentId: page.documentId, result:
      o.func?.name === "draftKey" ? await o.func(page.url) : {ready:true}}]}
  };
  const context = vm.createContext({chrome, URL, TextEncoder, crypto:require("node:crypto").webcrypto,
    setTimeout: (fn, delay) => {
      if ([500,1000,2000,4000,8000].includes(delay)) { const id = Symbol(); timers.set(id,fn); return id; }
      return setImmediate(fn);
    }, clearTimeout: id => timers.delete(id)});
  vm.runInContext(source, context);
  return {select: tab => { chrome.action.onClicked.fire(tab); return vm.runInContext("clicks", context); },
    idle: () => vm.runInContext("clicks",context), ports: () => ports, page, badges, state, timers,
    qualities, replies, titles, port, chrome};
}

test("missing URL reports a readable error", async () => {
  const app = setup();
  await app.select({id:9});
  assert.deepEqual(app.titles, ["请打开公众号编辑页"]);
});

test("capture retries, echoes request IDs and refuses a different active tab", async () => {
  const app = setup();
  await app.select({id:9,url:"https://mp.weixin.qq.com/editor"});
  await app.port.onMessage.fire({op:"screenshot",requestId:"first"});
  assert.deepEqual(app.qualities,[75,45,20]);
  assert.equal(app.replies[0].requestId,"first");
  assert.equal(app.replies[0].value.data,"ok");
  app.chrome.tabs.query=async () => [{id:10}];
  await app.port.onMessage.fire({op:"screenshot",requestId:"second"});
  assert.equal(app.replies[1].requestId,"second");
  assert.match(app.replies[1].error,/公众号/);
  assert.deepEqual(app.qualities,[75,45,20]);
});

test("late script result is discarded after switching away and back", async () => {
  const app = setup();
  const url = "https://mp.weixin.qq.com";
  await app.select({id:9,url});
  let finish;
  const execute = app.chrome.scripting.executeScript;
  app.chrome.scripting.executeScript = options => options.args
    ? new Promise(resolve => { finish = resolve; }) : execute(options);
  const pending = app.port.onMessage.fire({op:"read",requestId:"old"});
  await app.select({id:10,url});
  await app.select({id:9,url});
  finish([{result:{value:"old draft"}}]);
  await pending;
  assert.equal(app.replies[0].requestId,"old");
  assert.match(app.replies[0].error,/编辑页已切换/);
});

test("refresh pauses commands and rebinds only the same saved article", async () => {
  const a = setup();
  await a.select({id:9,url:a.page.url});
  a.chrome.tabs.onUpdated.fire(9,{status:"loading"});
  await a.port.onMessage.fire({op:"save",requestId:"paused"});
  assert.match(a.replies[0].error,/重新加载/);
  a.page.documentId = "fresh";
  a.chrome.tabs.onUpdated.fire(9,{status:"complete"});
  await a.idle();
  assert.equal(a.state.draftBinding.documentId,"fresh");
  assert.equal(a.badges.at(-1),"ON");
  a.page.url += "&idx=2";
  a.chrome.tabs.onUpdated.fire(9,{url:a.page.url});
  await a.idle();
  assert.equal(a.state.draftBinding,undefined);
  assert.equal(a.badges.at(-1),"ERR");
});

test("host loss and worker restart restore binding; manual disconnect clears it", async () => {
  const a = setup();
  await a.select({id:9,url:a.page.url});
  a.port.onDisconnect.fire();
  await a.idle();
  await [...a.timers.values()][0]();
  assert.equal(a.ports(),2);
  const restarted = setup(a.state);
  await restarted.idle();
  assert.equal(restarted.badges.at(-1),"ON");
  await restarted.select({id:9,url:a.page.url});
  assert.equal(a.state.draftBinding,undefined);
});

test("new unsaved document requires manual selection after refresh", async () => {
  const a = setup();
  a.page.url = "https://mp.weixin.qq.com/editor";
  await a.select({id:9,url:a.page.url});
  a.page.documentId = "other";
  a.chrome.tabs.onUpdated.fire(9,{status:"loading"});
  a.chrome.tabs.onUpdated.fire(9,{status:"complete"});
  await a.idle();
  assert.equal(a.state.draftBinding,undefined);
});

test("a failing host exhausts five retries and releases the binding", async () => {
  const a = setup();
  await a.select({id:9,url:a.page.url});
  for (let attempt = 0; attempt < 5; attempt++) {
    a.port.onDisconnect.fire();
    await a.idle();
    assert.equal(a.timers.size,1);
    await [...a.timers.values()][0]();
  }
  a.port.onDisconnect.fire();
  await a.idle();
  assert.equal(a.ports(),6);
  assert.equal(a.state.draftBinding,undefined);
  assert.match(a.titles.at(-1),/自动重连结束/);
});

test("closing the selected tab cancels scheduled recovery", async () => {
  const a = setup();
  await a.select({id:9,url:a.page.url});
  a.port.onDisconnect.fire();
  await a.idle();
  const late = [...a.timers.values()][0];
  await a.chrome.tabs.onRemoved.fire(9);
  await late();
  assert.equal(a.state.draftBinding,undefined);
  assert.equal(a.ports(),1);
});
