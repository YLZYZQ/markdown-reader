'use strict';

// Keep the source that produced the current visual model. A view conversion is
// not a user transaction. Source mode always owns the text it displays.
(function (root) {
  const normalize = (source) => source.replace(/\r\n?/g, '\n');
  function project(source, rendered, edited) {
    if (rendered === edited) return { text: source, review: false };
    if (source === rendered) return { text: edited, review: false };

    // Reuse the exact lines outside the edit when source and model align.
    // If an edited range includes a conversion we can't map, require review.
    const original = source.split('\n');
    const before = rendered.split('\n');
    const after = edited.split('\n');
    if (original.length !== before.length) return { text: edited, review: true };
    let start = 0;
    while (start < before.length && before[start] === after[start]) start++;
    let a = before.length;
    let b = after.length;
    while (a > start && b > start && before[a - 1] === after[b - 1]) { a--; b--; }
    const changed = after.slice(start, b);
    let review = false;
    for (let i = start; i < a; i++) {
      if (original[i] === before[i]) continue;
      const offset = i - start;
      if (a === b && changed[offset] === before[i]) {
        changed[offset] = original[i];
        continue;
      }
      // Preserve the user's list marker when Toast UI normalizes it to '*'.
      const bullet = original[i].match(/^(\s*)([-+]) /);
      if (a === b && bullet && original[i].replace(/^(\s*)[-+] /, '$1* ') === before[i] &&
          changed[offset].startsWith(bullet[1] + '* ')) {
        changed[offset] = bullet[0] + changed[offset].slice(bullet[0].length);
      } else {
        review = true;
      }
    }
    return { text: original.slice(0, start).concat(changed, original.slice(a)).join('\n'), review };
  }

  function attach(editor, initialValue) {
    const read = editor.getMarkdown.bind(editor);
    const switchMode = editor.changeMode.bind(editor);
    let source = normalize(initialValue);
    let rendered = read();
    let pendingReview = null;
    let changing = false;
    let cachedDoc, cachedSnapshot;
    const lastViews = new WeakMap();
    // Toast UI's setModel / setMarkdown is a replace-all transaction. Do not
    // let it merge with the first keystroke, or Undo can empty the document.
    function startView(view) {
      const { doc, selection, plugins } = view.state;
      const previous = lastViews.get(view);
      if (previous?.doc.eq(doc)) {
        const restored = selection.constructor.fromJSON(previous.doc, selection.toJSON());
        view.updateState(previous.apply(previous.tr.setSelection(restored)));
      } else {
        view.updateState(view.state.constructor.create({ doc, selection, plugins }));
      }
    }
    if (editor.isMarkdownMode()) startView(editor.mdEditor.view);
    function snapshot() {
      // Immutable PM documents can share one serialization across change
      // detection, outline updates, recovery and an eventual save.
      const doc = editor.getCurrentModeEditor().view.state.doc;
      if (!changing && doc === cachedDoc) return cachedSnapshot;
      const value = read();
      const result = editor.isMarkdownMode() ? { text: value, review: false } : project(source, rendered, value);
      const snapshot = { text: result.text, original: pendingReview ?? source,
        review: result.review || (pendingReview !== null && result.text !== pendingReview) };
      if (!changing) {
        cachedDoc = doc;
        cachedSnapshot = snapshot;
      }
      return snapshot;
    }
    editor.changeMode = function (mode, withoutFocus) {
      if (editor.mode === mode) return;
      const state = snapshot();
      const leaving = editor.getCurrentModeEditor().view;
      lastViews.set(leaving, leaving.state);
      changing = true;
      try {
        switchMode(mode, withoutFocus);
        if (editor.isMarkdownMode() && read() !== state.text) {
          // Toast UI creates the Markdown view from a fresh serialization.
          // Restore the actual working copy, including unsaved source edits.
          editor.setMarkdown(state.text, false);
        }
        startView(editor.getCurrentModeEditor().view);
        pendingReview = state.review ? state.original : null;
        source = state.text;
        rendered = read();
      } finally {
        cachedDoc = null;
        changing = false;
      }
    };
    return {
      snapshot,
      get changing() { return changing; },
      acknowledge(text) {
        if (snapshot().text !== text) return;
        pendingReview = null;
        cachedDoc = null;
        source = text;
        rendered = read();
      },
    };
  }
  const api = { project, attach };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DocumentSource = api;
})(globalThis);
