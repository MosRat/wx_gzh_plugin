(() => {
  const maxBytes = 24 * 1024 * 1024;
  const tags = new Set("article main section div p span h1 h2 h3 h4 h5 h6 strong b em i u s sub sup blockquote ul ol li br hr figure figcaption table thead tbody tr td th pre code img".split(" "));
  const styles = new Set(("color background-color font-size font-weight font-style font-family line-height letter-spacing text-align text-indent text-decoration white-space word-break overflow-wrap display flex-direction justify-content align-items flex-grow width height max-width min-width box-sizing box-shadow border border-width border-color border-style border-top border-bottom border-left border-right border-radius margin margin-top margin-right margin-bottom margin-left padding padding-top padding-right padding-bottom padding-left").split(" "));
  let current, timer;

  function discard() {
    clearTimeout(timer);
    current = undefined;
  }
  function cdn(value) {
    const url = new URL(value, "https://mp.weixin.qq.com/");
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password ||
        url.port || !["mmbiz.qpic.cn", "mmbiz.qlogo.cn"].includes(url.hostname))
      throw Error("图片必须为内嵌 PNG/JPEG、cid 引用或微信图床地址");
    url.protocol = "https:";
    return url.href;
  }

  const blockTags = new Set("article main section div p h1 h2 h3 h4 h5 h6 blockquote ul ol li br hr figure figcaption table thead tbody tr td th pre".split(" "));

  // Compare text across block boundaries even when the editor removes source
  // indentation. Inline words remain adjacent unless separated by real space.
  function articleText(root) {
    const parts = [];
    function visit(node) {
      if (node.nodeType === 3) { parts.push(node.data); return; }
      const block = blockTags.has(node.localName);
      if (block) parts.push(" ");
      for (const child of node.childNodes) visit(child);
      if (block) parts.push(" ");
    }
    for (const child of root.childNodes) visit(child);
    return parts.join("").replace(/\s+/g, " ").trim();
  }

  function prepare(doc, task) {
    const {html, images} = JSON.parse(task.buffer);
    if (typeof html !== "string" || !images || typeof images !== "object") throw Error("无效 HTML");
    // Template contents are inert: inspect input without fetching any of its resources.
    const parsed = doc.createElement("template");
    parsed.innerHTML = html;
    const articles = parsed.content.querySelectorAll("article");
    if (articles.length > 1) throw Error("请选择单篇 article");
    const root = articles[0] || parsed.content;
    const clean = doc.createElement("template");
    const uploads = new Map();
    function copy(parent, source) {
      for (const node of source.childNodes) {
        if (node.nodeType === 3) { parent.append(node.textContent); continue; }
        if (node.nodeType !== 1 || node.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
        const tag = node.localName;
        if (node.hidden || ["script","style","template","iframe","object","title","head","noscript"].includes(tag)) continue;
        if (!tags.has(tag)) { copy(parent, node); continue; }
        const el = doc.createElement(tag);
        for (const key of node.style) {
          const value = node.style.getPropertyValue(key);
          if (styles.has(key) && !/url\s*\(|var\s*\(|[\\@]/i.test(value)) el.style.setProperty(key, value);
        }
        if (tag === "img") {
          let src = node.getAttribute("data-src") || node.getAttribute("src") || "";
          if (src.startsWith("cid:")) {
            const key = src.slice(4);
            if (!Object.hasOwn(images, key)) throw Error("缺少本地配图：" + key);
            src = images[key];
          }
          if (src.startsWith("data:")) {
            const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(src);
            const encoded = match?.[2] || "";
            const padding = encoded.endsWith("==") ? 2 : Number(encoded.endsWith("="));
            const size = Math.floor(encoded.length * 3 / 4) - padding;
            // Decode only the header; the image itself can be several MiB.
            const header = match && encoded.length % 4 !== 1 && (!padding || encoded.length % 4 === 0)
              ? atob(encoded.slice(0, 12)) : "";
            const magic = match?.[1] === "png" ? "\x89PNG\r\n\x1a\n" : "\xff\xd8\xff";
            if (size > 8 * 1024 * 1024 || !header.startsWith(magic))
              throw Error("内嵌配图需要有效的 PNG/JPEG（每张最多 8 MiB）");
            if (!uploads.has(src)) uploads.set(src, uploads.size);
            el.dataset.upload = String(uploads.get(src));
          } else el.src = cdn(src);
          el.alt = node.getAttribute("alt") || "";
          el.style.maxWidth = "100%";
        } else copy(el, node);
        parent.append(el);
      }
    }
    copy(clean.content, root);
    if (!clean.content.textContent.trim() && !clean.content.querySelector("img")) throw Error("正文为空");
    task.clean = clean;
    task.images = [...uploads.keys()];
    task.urls = [];
    task.buffer = "";
    return {uploads: task.images.length};
  }

  // Template edits only address nodes cloned from the bound editor. Input can
  // supply text and previously uploaded image slots, never markup or styles.
  function composeTemplate(field, operations, urls) {
    const tree = field.cloneNode(true);
    function at(path) {
      if (!Array.isArray(path) || !path.length) throw Error("缺少模板路径");
      return path.reduce((el, n) => {
        if (!Number.isSafeInteger(n) || n < 0 || !el.children[n]) throw Error("模板结构已改变");
        return el.children[n];
      }, tree);
    }
    for (const change of operations) {
      const el = at(change.path);
      if (change.op === "clone") {
        const children = [...el.children];
        const {first, end} = change;
        if (!Number.isInteger(first) || !Number.isInteger(end) || first < 0 ||
            first >= end || end >= children.length) throw Error("模板区块范围无效");
        for (const child of children.slice(first, end)) el.insertBefore(child.cloneNode(true), children[end]);
      } else if (change.op === "text") {
        const node = el.childNodes[change.index];
        if (node?.nodeType !== 3 || node.data !== change.before || typeof change.value !== "string")
          throw Error("模板文字与预期不符");
        node.data = change.value;
      } else if (change.op === "fill_empty_leaf") {
        if (!el.matches("span[leaf]") || el.childNodes.length !== 1 ||
            !el.firstElementChild?.matches("br.ProseMirror-trailingBreak") ||
            typeof change.value !== "string" || !change.value.trim()) throw Error("模板文字位置已改变");
        el.replaceChildren(el.ownerDocument.createTextNode(change.value));
      } else if (change.op === "image") {
        const {index, width, height} = change;
        if (el.localName !== "img" || !urls[index] || !Number.isSafeInteger(width) ||
            !Number.isSafeInteger(height) || width <= 0 || height <= 0) throw Error("模板配图参数无效");
        el.src = el.dataset.src = cdn(urls[index]);
        el.dataset.w = String(width);
        el.dataset.ratio = String(height / width);
      } else throw Error("未知模板操作");
    }
    return tree;
  }

  async function run(op, input, field, title) {
    const doc = field.ownerDocument;
    if (op === "rich_begin") {
      if (current) throw Error("已有图文导入进行中");
      if (input.title !== title || !Number.isSafeInteger(input.size) || input.size <= 0 || input.size > maxBytes)
        throw Error("目标标题不一致或稿件过大");
      current = {id: input.id, field, title, before: field.innerHTML, size: input.size, bytes: 0, buffer: ""};
    }
    const task = current;
    if (!task && op === "rich_discard") return {discarded: true};
    if (!task || task.id !== input.id || task.field !== field) throw Error("导入会话已失效，请检查连接及草稿");
    clearTimeout(timer);
    timer = setTimeout(discard, 120000);
    if (op === "rich_begin") return {ready: true};
    if (op === "rich_discard") { discard(); return {discarded: true}; }
    if (op === "rich_chunk") {
      if (task.clean || input.offset !== task.buffer.length || typeof input.data !== "string" ||
          input.data.length + input.offset > task.size) throw Error("图文分片顺序或长度有误");
      const bytes = task.bytes + new TextEncoder().encode(input.data).byteLength;
      if (bytes > maxBytes) throw Error("图文超过 24 MiB");
      task.bytes = bytes;
      task.buffer += input.data;
      return {received: task.buffer.length};
    }
    if (op === "rich_prepare" && !task.clean && task.buffer.length === task.size) return prepare(doc, task);
    if (!task.clean) throw Error("图文尚未完整接收");
    if (op === "rich_image" || op === "rich_uploaded") {
      if (input.index !== task.urls.length || input.index >= task.images.length) throw Error("图片顺序有误");
      if (op === "rich_image") return task.images[input.index];
      task.urls.push(cdn(input.url));
      return {uploaded: task.urls.length};
    }
    if (op === "rich_template_commit") {
      if (task.urls.length !== task.images.length || title !== task.title || field.innerHTML !== task.before)
        throw Error("模板或配图状态已改变");
      const updated = composeTemplate(field, input.operations, task.urls);
      field.focus();
      const changed = [...updated.children].map((el, i) => el.outerHTML !== field.children[i].outerHTML);
      for (const [i, el] of [...updated.children].entries()) {
        if (changed[i]) field.children[i].replaceWith(el.cloneNode(true));
      }
      field.dispatchEvent(new InputEvent("input", {bubbles:true, inputType:"insertReplacementText"}));
      await globalThis.wxEditorSupport.verify(() => field.textContent === updated.textContent &&
        [...field.querySelectorAll("img[data-src]")].map(img => img.dataset.src).join() ===
        [...updated.querySelectorAll("img[data-src]")].map(img => img.dataset.src).join(),
        "模板写入后回读不一致");
      discard();
      return {verified:true, uploaded:task.urls.length};
    }
    if (op !== "rich_commit" || task.urls.length !== task.images.length) throw Error("图文尚未就绪");
    if (title !== task.title || field.innerHTML !== task.before) throw Error("导入期间草稿有修改，请重新读取");
    for (const img of task.clean.content.querySelectorAll("img[data-upload]")) {
      img.src = task.urls[Number(img.dataset.upload)];
      delete img.dataset.upload;
    }
    const urls = [...task.clean.content.querySelectorAll("img")].map(img => img.src);
    const expected = articleText(task.clean.content);
    const selection = doc.getSelection(), range = doc.createRange();
    field.focus();
    range.selectNodeContents(field);
    selection.removeAllRanges();
    selection.addRange(range);
    globalThis.wxEditorSupport.edit(doc, "insertHTML", task.clean.innerHTML);
    await globalThis.wxEditorSupport.verify(() => {
      const actual = [...field.querySelectorAll("img:not(.ProseMirror-separator)")];
      return articleText(field) === expected && actual.length === urls.length &&
        actual.every((img, i) => cdn(img.getAttribute("data-src") || img.src) === urls[i]);
    }, "写入后回读不一致，请检查当前草稿");
    discard();
    return {verified: true, images: urls.length, uploaded: task.urls.length, characters: expected.length};
  }
  globalThis.wxRichImport = run;
})();
