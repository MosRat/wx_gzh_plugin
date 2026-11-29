(() => {
  const {verify, visible} = globalThis.wxEditorSupport;
  // Two sibling credit paragraphs with a role separator.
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
    await verify(() => {
      const bars = [...field.querySelectorAll("p")].filter(p => /^[丨|]/.test(p.textContent));
      return bars.length === 2 && Math.abs(bars[0].getBoundingClientRect().left - bars[1].getBoundingClientRect().left) <= 0.5;
    }, "编辑器未确认两行竖线对齐");
    return {aligned: true};
  }

  // Caption row: rule, ornament, text, ornament, rule.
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
    await verify(() => {
      const result = [...field.querySelectorAll("p")].find(el => el.textContent.trim() === caption);
      return result?.style.textAlign === "center" && result.style.letterSpacing === "0px";
    }, "编辑器未保留图注样式");
    return {caption, verified: true};
  }

  // A background-image wrapper containing exactly one heading.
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
    await verify(() => {
      const current = [...field.querySelectorAll("p")].find(el => el.textContent.trim() === text);
      const container = current?.closest('section[style*="background-image"]');
      return container && getComputedStyle(container).paddingLeft === "8px" &&
        getComputedStyle(container).paddingRight === "8px" && current.style.letterSpacing === "0px";
    }, "编辑器未保留横幅样式");
    return {title: text, verified: true};
  }

  globalThis.wxTemplates = {alignCredits, fitCaption, fitBanner};
})();
