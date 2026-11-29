(() => {
  // A background tab may not receive animation frames. Use a bounded timer
  // there as well so verification can finish after the editor reconciles DOM.
  async function verify(check, message) {
    const deadline = performance.now() + 2000;
    let matches = 0;
    while (performance.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 32));
      matches = check() ? matches + 1 : 0;
      if (matches === 2) return;
    }
    throw Error(message);
  }
  function visible(el) {
    return el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
  }
  // Chromium's editing command participates in undo and emits a trusted
  // editing transaction. Raw innerHTML bypasses the editor's document model.
  function edit(doc, command, value) {
    if (!doc.execCommand(command, false, value)) throw Error("编辑器拒绝写入");
  }
  globalThis.wxEditorSupport = {verify, visible, edit};
})();
