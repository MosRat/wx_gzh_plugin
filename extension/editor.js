(() => {
  const {visible, verify, edit} = globalThis.wxEditorSupport;
  const boundUrl = location.href;
  let boundField;
  function body() {
    const fields = [];
    const officialLayout = !!document.querySelector("#js_title_main, #ueditor_0.mock-iframe");
    let frames = 0;
    let editables = 0;
    function scan(doc, articleFrame = false) {
      for (const el of doc.querySelectorAll('[contenteditable], body')) {
        if (!visible(el) || !(el.isContentEditable || (el === doc.body && doc.designMode === "on"))) continue;
        if (el.parentElement?.isContentEditable) continue;
        editables++;
        if (el.closest("#js_title_main, #js_author_area, #js_reprint_source, #js_description_area")) continue;
        const articleBody = el.matches("#ueditor_0, .edui-body-container") ||
          el.closest("#ueditor_0 .rich_media_content, #js_content_editor") ||
          (articleFrame && el === doc.body);
        if (articleBody || (!officialLayout && el.matches(".ProseMirror, #js_editor"))) fields.push(el);
      }
      for (const frame of doc.querySelectorAll("iframe")) {
        if (!visible(frame)) continue;
        frames++;
        const child = frame.contentDocument;
        if (child) scan(child, frame.matches('[id^="ueditor_"],.edui-editor-iframeholder iframe') ||
          !!frame.closest('#js_editor, #js_content_editor'));
      }
    }
    scan(document);
    if (boundField) {
      if (fields.includes(boundField)) return boundField;
      throw Error("已连接的正文区域发生变化，请断开后重新选择正文。");
    }
    if (fields.length > 1) {
      const focused = fields.filter(el => {
        let doc = el.ownerDocument;
        if (!el.contains(doc.activeElement)) return false;
        while (doc !== document) {
          const frame = doc.defaultView.frameElement;
          if (!frame || frame.ownerDocument.activeElement !== frame) return false;
          doc = frame.ownerDocument;
        }
        return true;
      });
      if (focused.length !== 1) throw Error(`检测到 ${fields.length} 个编辑区。请点击文章正文，使光标出现在段落中，然后再点击扩展图标。`);
      boundField = focused[0];
      return boundField;
    }
    if (fields.length !== 1) throw Error(
      `正文候选 ${fields.length}，可编辑区域 ${editables}，可见 iframe ${frames}。请进入图文编辑页，等正文加载后再连接。`);
    boundField = fields[0];
    return boundField;
  }
  function metadata() {
    const titleEditor = document.querySelector("#js_title_main .title-editor__input .ProseMirror");
    return {
      title: titleEditor && visible(titleEditor) ? titleEditor : document.querySelector("#title"),
      author: document.querySelector("#js_author_area #author"),
      summary: document.querySelector("#js_description_area #js_description")
    };
  }
  function describe(el) {
    if (!el) return {present: false, writable: false, value: null};
    return {
      present: true,
      writable: !!visible(el) && (el.isContentEditable || ("value" in el && !el.readOnly && !el.disabled)),
      value: "value" in el ? el.value : el.innerText.trim()
    };
  }
  function getLayout(field, text) {
    const win = field.ownerDocument.defaultView;
    const rect = el => {
      const {x, y, width, height} = el.getBoundingClientRect();
      return {x, y, width, height};
    };
    const images = [...field.querySelectorAll("img")];
    const blocks = [...field.querySelectorAll("p,h1,h2,h3,h4,h5,h6")].filter(el => visible(el) && el.innerText.trim());
    const offset = text?.offset ?? 0;
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error("offset 应为非负整数");
    return {
      viewport: {width: win.innerWidth, height: win.innerHeight},
      body: rect(field), imageCount: images.length,
      imagesPending: images.filter(el => !el.complete).length,
      imagesWithoutPixels: images.filter(el => el.complete && !el.naturalWidth).length,
      blockCount: blocks.length,
      blocks: blocks.slice(offset, offset + 40).map((el, i) => {
        const css = win.getComputedStyle(el);
        return {index: offset + i, text: el.innerText.slice(0, 200), rect: rect(el),
          fontSize: css.fontSize, lineHeight: css.lineHeight, textAlign: css.textAlign};
      })
    };
  }

  function showPassage(field, text) {
    if (typeof text !== "string" || !text.trim()) throw Error("需要段落中的一段文字");
    const matches = [...field.querySelectorAll("p,h1,h2,h3,h4,h5,h6")]
      .filter(el => visible(el) && el.innerText.includes(text));
    if (matches.length !== 1) throw Error("请提供能唯一定位段落的文字");
    matches[0].scrollIntoView({block: "center", behavior: "instant"});
    return {text: matches[0].innerText.slice(0, 200)};
  }

  // Map collapsed whitespace back to the UTF-16 offsets required by Range.
  function uniquePassage(source, query) {
    const offsets = [];
    let normalized = "";
    for (const token of source.matchAll(/\s+|\S/g)) {
      offsets.push(token.index);
      normalized += /\s/.test(token[0]) ? " " : token[0];
    }
    offsets.push(source.length);
    const needle = query.replace(/\s+/g, " ");
    const start = normalized.indexOf(needle);
    if (start < 0 || normalized.indexOf(needle, start + 1) >= 0) throw Error("可见原文不存在或不唯一");
    return {start: offsets[start], end: offsets[start + needle.length]};
  }

  async function replacePassage(field, text) {
    const {oldText, newText} = text;
    if (!oldText || typeof oldText !== "string" || typeof newText !== "string") throw Error("需要原段落和替换文本");
    const doc = field.ownerDocument;
    const nodes = [];
    let raw = "";
    function boundary() {
      if (raw && !raw.endsWith("\n")) raw += "\n";
    }
    function visit(element) {
      const css = doc.defaultView.getComputedStyle(element);
      if (css.display === "none" || css.contentVisibility === "hidden") return;
      const block = !["inline", "contents", "inline-block", "inline-flex", "inline-grid", "inline-table"].includes(css.display);
      if (block || element.localName === "br") boundary();
      for (const node of element.childNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) visit(node);
        else if (node.nodeType === Node.TEXT_NODE && node.length && css.visibility === "visible") {
          nodes.push({node, start: raw.length});
          raw += node.data;
        }
      }
      if (block) boundary();
    }
    visit(field);
    const {start: index, end} = uniquePassage(raw, oldText);
    const first = nodes.find(item => item.start <= index && item.start + item.node.length > index);
    const last = nodes.find(item => item.start < end && item.start + item.node.length >= end);
    if (!first || !last) throw Error("请选择以文字开头和结尾的片段");
    const range = doc.createRange();
    range.setStart(first.node, index - first.start);
    range.setEnd(last.node, end - last.start);
    if (range.cloneContents().querySelector("img,video,iframe,svg,audio,canvas,object,input,[contenteditable=false]")) throw Error("选区含有非文字内容");
    field.focus();
    const sel = doc.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    const selectedText = nodes.filter(item => item.start < end && item.start + item.node.length > index)
      .map(item => item.node.data.slice(Math.max(0, index - item.start), end - item.start)).join("");
    if (range.toString() !== selectedText) throw Error("选区包含隐藏内容");
    const before = field.innerText;
    const rendered = uniquePassage(before, oldText);
    const normalize = value => value.replace(/\s+/g, " ").trim();
    const expected = normalize(before.slice(0, rendered.start) + newText + before.slice(rendered.end));
    edit(doc, newText ? "insertText" : "delete", newText);
    await verify(() => normalize(field.innerText) === expected, "局部替换回读不一致");
    return {verified: true};
  }

  globalThis.wxDraftCommand = async ({op, text}) => {
    if (location.href !== boundUrl) throw Error("编辑页地址已改变，请等待重新连接");
    const field = body();
    const meta = metadata();
    const title = describe(meta.title).value;
    if (op.startsWith("rich_")) return globalThis.wxRichImport(op, text, field, title);
    if (op === "status") return {ready: true, title};
    if (op === "read") return {text: field.innerText, html: field.innerHTML, title};
    if (op === "regions") {
      const fields = Object.fromEntries(Object.entries(meta).map(([name, el]) => [name, describe(el)]));
      fields.body = {present: true, writable: true, text: field.innerText, imageCount: field.querySelectorAll("img").length};
      return {schemaVersion: 1, fields};
    }
    if (op === "layout") return getLayout(field, text);
    if (op === "show_passage") return showPassage(field, text);
    if (op === "align_credits") return globalThis.wxTemplates.alignCredits(field);
    if (op === "fit_caption") return globalThis.wxTemplates.fitCaption(field, text);
    if (op === "fit_banner") return globalThis.wxTemplates.fitBanner(field, text);
    if (op === "replace_passage") return replacePassage(field, text);
    if (op.startsWith("set_")) {
      const name = op.slice(4);
      if (!Object.hasOwn(meta, name) || typeof text !== "string") throw Error("无效字段或文本");
      const el = meta[name];
      if (!describe(el).writable) throw Error("字段缺失、隐藏或只读：" + name);
      if (name !== "summary" && /[\r\n]/.test(text)) throw Error("该字段仅支持单行");
      if (el.maxLength >= 0 && text.length > el.maxLength) throw Error("超出字段长度限制");
      el.focus();
      if (el.isContentEditable) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const selection = document.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        if (text || el.textContent) {
          edit(document, text ? "insertText" : "delete", text);
        }
      } else {
        el.value = text;
        el.dispatchEvent(new Event("input", {bubbles: true}));
        el.dispatchEvent(new Event("change", {bubbles: true}));
      }
      await verify(() => describe(metadata()[name]).value === text, "字段写入后回读不一致：" + name);
      const result = describe(metadata()[name]);
      return {field: name, ...result};
    }
    if (op === "save") {
      const buttons = [...document.querySelectorAll('button,a,[role="button"]')].filter(el =>
        visible(el) && !el.matches(':disabled,[aria-disabled="true"],.disabled') &&
        ["保存为草稿","保存草稿"].includes(el.innerText.trim()));
      if (buttons.length !== 1) throw Error("无法唯一定位保存草稿按钮");
      buttons[0].click();
      return {clicked: true, message: "已点击保存，请在页面确认结果"};
    }
    if (!["append","replace"].includes(op) || typeof text !== "string" || !text.trim())
      throw Error("需要有效的正文和编辑方式");
    const editorDoc = field.ownerDocument;
    field.focus();
    const range = editorDoc.createRange();
    range.selectNodeContents(field);
    if (op === "append") range.collapse(false);
    const selection = editorDoc.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const before = field.innerText;
    const normalize = s => s.replace(/\s+/g, " ").trim();
    const html = text.split(/\r\n?|\n/).map(line => {
      const p = document.createElement("p");
      p.textContent = line;
      if (!line) p.append(document.createElement("br"));
      return p.outerHTML;
    }).join("");
    edit(editorDoc, "insertHTML", html);
    await verify(() => {
      const actual = normalize(field.innerText);
      return op === "replace" ? actual === normalize(text) :
        actual.startsWith(normalize(before)) && actual.endsWith(normalize(text)) && field.innerText !== before;
    }, "写入后正文与预期不一致，请读取草稿检查后再操作");
    return {verified: true, characters: field.innerText.length};
  };
  try { body(); return {ready: true}; } catch (error) { return {error: error.message}; }
})()
