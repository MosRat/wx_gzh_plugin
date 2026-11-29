const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require.resolve("../extension/worker.js"), "utf8");

function event() {
  return {addListener(fn) { this.fire = fn; }};
}

function setup() {
  const qualities = [], replies = [], titles = [];
  const port = {onMessage: event(), onDisconnect: event(), postMessage: m => replies.push(m)};
  const chrome = {
    action: {onClicked: event(), setBadgeText: async () => {}, setTitle: async o => titles.push(o.title)},
    runtime: {connectNative: () => port},
    tabs: {onRemoved: event(), onUpdated: event(), get: async () => ({windowId: 1}),
      query: async () => [{id: 9}], captureVisibleTab: async (_, {quality}) => {
        qualities.push(quality);
        return "data:image/jpeg;base64," + (quality !== 20 ? "a".repeat(950000) : "ok");
      }},
    scripting: {executeScript: async () => [{documentId: "doc", result: {ready:true}}]}
  };
  const context = vm.createContext({chrome, URL, setTimeout: fn => setImmediate(fn)});
  vm.runInContext(source, context);
  return {select: tab => { chrome.action.onClicked.fire(tab); return vm.runInContext("clicks", context); },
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
