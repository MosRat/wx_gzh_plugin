(() => {
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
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
      const focused = fields.filter(el => el.contains(el.ownerDocument.activeElement));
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

  async function alignCredits(field) {
    const rows = ["图文", "排版"].map(label => {
      const hits = [...field.querySelectorAll("p")].filter(p => new RegExp("^" + label + "\\s*[丨|]").test(p.textContent.trim()));
      if (hits.length !== 1) throw Error("无法唯一匹配署名：" + label);
      return hits[0];
    });
    const group = rows[0].parentElement;
    if (rows[1].parentElement !== group || [...group.children].some(el => el.textContent.trim() && !rows.includes(el)))
      throw Error("署名区域结构不匹配");
    const updated = group.cloneNode(true);
    updated.style.display = "inline-block";
    updated.style.maxWidth = "100%";
    updated.style.textAlign = "left";
    for (const row of rows) {
      const paragraph = updated.children[[...group.children].indexOf(row)];
      const [,label,separator,name] = row.textContent.trim().match(/^(图文|排版)\s*([丨|])\s*(.+)$/u);
      const line = document.createElement("section");
      line.style.cssText = "display:flex;align-items:baseline;text-align:left;";
      const role = document.createElement("section");
      role.style.cssText = "flex:0 0 2.5em;width:2.5em;text-align:left;";
      const credit = document.createElement("section");
      credit.style.cssText = "flex:0 1 auto;text-align:left;";
      for (const [cell, value] of [[role,label],[credit,separator + name.trim()]]) {
        const p = paragraph.cloneNode(false);
        p.style.textAlign = "left";
        const strong = document.createElement("strong");
        strong.textContent = value;
        p.append(strong);
        cell.append(p);
        line.append(cell);
      }
      paragraph.replaceWith(line);
    }
    group.replaceWith(updated);
    await new Promise(resolve => setTimeout(resolve, 350));
    const bars = [...field.querySelectorAll("p")].filter(p => /^[丨|]/.test(p.textContent));
    if (bars.length !== 2 || Math.abs(bars[0].getBoundingClientRect().left - bars[1].getBoundingClientRect().left) > 0.5)
      throw Error("编辑器未确认两行竖线对齐");
    return {aligned: true};
  }

  async function fitCaption(field, text) {
    const phrases = Array.isArray(text) ? text : [];
    const caption = phrases.length ? phrases.join("") : text;
    const captions = [...field.querySelectorAll("p")].filter(p => p.textContent.trim() === caption);
    if (captions.length !== 1) throw Error("图注未唯一匹配");
    const row = captions[0].closest('section[style*="display: flex"]');
    if (!row || row.children.length !== 5 || !row.children[2].contains(captions[0]) ||
        ![1,3].every(i => row.children[i].querySelector("img[src]")))
      throw Error("图注未匹配两侧带装饰的模板");
    const updated = row.cloneNode(true);
    const center = updated.children[2];
    center.style.flex = "0 1 auto";
    center.style.minWidth = "0";
    for (const i of [1,3]) {
      updated.children[i].style.flex = "0 0 11px";
      updated.children[i].style.minWidth = "0";
    }
    const p = center.querySelector("p");
    p.style.textAlign = "center";
    p.style.textWrap = "balance";
    p.style.letterSpacing = "0px";
    if (phrases.length) {
      p.replaceChildren(...phrases.map(phrase => {
        const span = document.createElement("span");
        span.style.cssText = "display:inline-block;max-width:100%;";
        span.textContent = phrase;
        return span;
      }));
    }
    row.replaceWith(updated);
    await new Promise(resolve => setTimeout(resolve, 150));
    const result = [...field.querySelectorAll("p")].find(el => el.textContent.trim() === caption);
    if (result?.style.textAlign !== "center" || result.style.letterSpacing !== "0px")
      throw Error("编辑器未保留图注样式");
    return {caption, verified: true};
  }

  async function fitBanner(field, text) {
    const matches = [...field.querySelectorAll("p")].filter(p => visible(p) && p.textContent.trim() === text);
    if (matches.length !== 1) throw Error("请提供一条唯一匹配的横幅标题");
    const p = matches[0];
    const banner = p.closest('section[style*="background-image"]');
    if (!banner || banner.textContent.trim() !== text || !banner.style.backgroundImage.includes("url("))
      throw Error("标题未匹配独立的背景图横幅");
    const updated = banner.cloneNode(true);
    updated.style.paddingLeft = "8px";
    updated.style.paddingRight = "8px";
    updated.querySelector("p").style.letterSpacing = "0px";
    banner.replaceWith(updated);
    await new Promise(resolve => setTimeout(resolve, 150));
    const current = [...field.querySelectorAll("p")].find(el => el.textContent.trim() === text);
    const container = current?.closest('section[style*="background-image"]');
    if (!container || getComputedStyle(container).paddingLeft !== "8px" ||
        getComputedStyle(container).paddingRight !== "8px" || current.style.letterSpacing !== "0px")
      throw Error("编辑器未保留横幅样式");
    return {title: text, verified: true};
  }

  async function replacePassage(field, text) {
    const {oldText, newText} = text;
    if (!oldText || typeof oldText !== "string" || !newText || typeof newText !== "string") throw Error("需要原段落和替换文本");
    const doc = field.ownerDocument;
    const walker = doc.createTreeWalker(field, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let raw = "";
    while (walker.nextNode()) {
      nodes.push({node: walker.currentNode, start: raw.length});
      raw += walker.currentNode.data;
    }
    const index = raw.indexOf(oldText);
    if (index < 0 || raw.indexOf(oldText, index + 1) >= 0) throw Error("原文不存在或匹配不唯一");
    const end = index + oldText.length;
    const first = nodes.find(item => item.start + item.node.length > index);
    const last = nodes.find(item => item.start + item.node.length >= end);
    const range = doc.createRange();
    range.setStart(first.node, index - first.start);
    range.setEnd(last.node, end - last.start);
    if (range.cloneContents().querySelector("img,video,iframe,br")) throw Error("选区含有非文字内容");
    field.focus();
    const sel = doc.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    if (!doc.execCommand("insertText", false, newText)) throw Error("编辑器拒绝写入");
    await new Promise(resolve => setTimeout(resolve, 100));
    if (field.textContent !== raw.slice(0,index) + newText + raw.slice(end)) throw Error("局部替换回读不一致");
    return {verified: true};
  }

  globalThis.wxDraftCommand = async ({op, text}) => {
    const field = body();
    const meta = metadata();
    const title = describe(meta.title).value;
    if (op === "status") return {ready: true, title};
    if (op === "read") return {text: field.innerText, html: field.innerHTML, title};
    if (op === "regions") {
      const fields = Object.fromEntries(Object.entries(meta).map(([name, el]) => [name, describe(el)]));
      fields.body = {present: true, writable: true, text: field.innerText, imageCount: field.querySelectorAll("img").length};
      return {schemaVersion: 1, fields};
    }
    if (op === "layout") return getLayout(field, text);
    if (op === "show_passage") return showPassage(field, text);
    if (op === "align_credits") return alignCredits(field);
    if (op === "fit_caption") return fitCaption(field, text);
    if (op === "fit_banner") return fitBanner(field, text);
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
          if (!document.execCommand(text ? "insertText" : "delete", false, text)) throw Error("编辑器拒绝写入");
        }
      } else {
        el.value = text;
        el.dispatchEvent(new Event("input", {bubbles: true}));
        el.dispatchEvent(new Event("change", {bubbles: true}));
      }
      await new Promise(resolve => setTimeout(resolve, 100));
      const result = describe(metadata()[name]);
      if (result.value !== text) throw Error("字段写入后回读不一致：" + name);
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
    if (!editorDoc.execCommand("insertHTML", false, html)) throw Error("编辑器拒绝写入，请检查页面");
    await new Promise(resolve => setTimeout(resolve, 100));
    const actual = normalize(field.innerText);
    if (op === "replace" ? actual !== normalize(text) :
      !actual.startsWith(normalize(before)) || !actual.endsWith(normalize(text)) || field.innerText === before)
      throw Error("写入后正文与预期不一致，请读取草稿检查后再操作");
    return {verified: true, characters: field.innerText.length};
  };
  try { body(); return {ready: true}; } catch (error) { return {error: error.message}; }
})()
