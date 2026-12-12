'use strict';

window.PaperMath = (() => {
  const MAX_LENGTH = 4096;
  const MAX_FORMULAS = 300;
  const views = new WeakMap();
  const pending = new WeakMap();

  // A single dollar must hug its contents. In particular "$5 and $10"
  // is prose. A NUL marks an opaque node such as inline code or an image.
  function* formulas(text) {
    const delimiters = /(?<![\\$])\${1,2}(?!\$)|\n{2,}|[\n\0`]|~{3,}/g;
    let open = null;
    for (const { 0: token, index } of text.matchAll(delimiters)) {
      if (token[0] !== '$') {
        // An unmatched delimiter in a code sample must not consume prose
        // beyond its closing backtick or fence.
        if (token !== '\n' || open?.length !== 2) open = null;
        continue;
      }
      const block = token.length === 2;
      const end = index + token.length;
      if (open && open.length === token.length && (block ||
          (!/\s/.test(text[index - 1]) && !/\d/.test(text[end])))) {
        const start = open.index;
        open = null;
        if (index - start <= MAX_LENGTH) {
          const tex = text.slice(start + token.length, index).trim();
          if (tex) yield { start, end, tex, block };
        }
      } else if (block || (open?.length !== 2 && !/\s/.test(text[end]))) {
        open = { index, length: token.length };
      }
    }
  }

  function renderer(source) {
    // Markdown consumes escapes, and can interpret a pair of '*' inside
    // LaTeX as emphasis. Recover the original TeX where that happened.
    const originals = new Map();
    const key = (tex, block) => (block ? '$$' : '$') + tex;
    for (const { tex, block } of formulas(source)) {
      originals.set(key(tex, block), tex);
      const unescaped = tex.replace(/\\([\\{}_$*%#&[\]()])/g, '$1');
      if (tex !== unescaped && !originals.has(key(unescaped, block))) originals.set(key(unescaped, block), tex);
      if (tex.includes('*')) {
        const plain = key(unescaped.replace(/\*/g, ''), block);
        if (!originals.has(plain)) originals.set(plain, tex);
      }
      if (originals.size >= MAX_FORMULAS * 3) break;
    }
    let remaining = MAX_FORMULAS;
    return ({ tex, block }) => {
      const latex = originals.get(key(tex, block));
      if (!latex || remaining-- <= 0) return null;
      const span = document.createElement('span');
      span.className = block ? 'paper-math paper-math-block' : 'paper-math';
      let refused = false;
      try {
        window.katex.render(latex, span, {
          output: 'mathml', displayMode: block, throwOnError: true,
          maxSize: 20, maxExpand: 500, strict: 'error',
          trust: () => { refused = true; return false; }
        });
        return refused ? null : span;
      } catch {
        return null; // Keep the source visible on malformed or unsupported input.
      }
    };
  }

  // Only the non-editable Markdown preview can be modified directly.
  function renderPreview(preview, source) {
    if (!preview || !window.katex || !source.includes('$')) return;
    const render = renderer(source);
    for (const block of preview.querySelectorAll('p,h1,h2,h3,h4,h5,h6,th,td')) {
      if (!block.textContent.includes('$') || block.closest('pre,code,.mermaid-diagram')) continue;
      const parts = [];
      let text = '';
      function collect(node) {
        if (node.nodeType === Node.TEXT_NODE) {
          parts.push({ node, start: text.length });
          text += node.data;
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          if (node.matches('pre,code,kbd,samp,script,style,svg,math,img,.paper-math,.mermaid-diagram')) {
            text += '\0';
          } else node.childNodes.forEach(collect);
        }
      }
      collect(block);
      // Replace from right to left, keeping earlier text offsets stable.
      for (const match of [...formulas(text)].reverse()) {
        const span = render(match);
        if (!span) continue;
        const first = parts.findLast(part => part.start <= match.start);
        const last = parts.findLast(part => part.start < match.end);
        const range = document.createRange();
        range.setStart(first.node, match.start - first.start);
        range.setEnd(last.node, match.end - last.start);
        range.deleteContents();
        range.insertNode(span);
      }
    }
  }

  // ProseMirror decorations are view-only. They never enter the document,
  // Markdown serializer, or undo history, and are removed before editing.
  function plugin({ instance, pmView, pmState }) {
    const data = { pmView, doc: null, decorations: null };
    views.set(instance, data);
    return {
      wysiwygPlugins: [() => new pmState.Plugin({
        props: { decorations: state => data.doc === state.doc ? data.decorations : null }
      })]
    };
  }

  function decorate(doc, source, { Decoration, DecorationSet }) {
    const render = renderer(source);
    const items = [];
    const hidden = { class: 'paper-math-hidden' };
    const widget = (pos, span) => Decoration.widget(pos, span, {
      side: -1, ignoreSelection: true, marks: []
    });
    let group = null;
    doc.descendants((node, pos, parent) => {
      if (!node.isTextblock) return true;
      if (node.type.name === 'codeBlock') { group = null; return false; }
      let text = '';
      node.forEach(child => {
        text += child.isText && !child.marks.some(mark => mark.type.name === 'code')
          ? child.text : '\0'.repeat(child.nodeSize);
      });
      // Toast UI represents every line of a display equation as a separate paragraph.
      if (group && (group.parent !== parent || group.next !== pos || !text.trim() ||
          group.tex.length > MAX_LENGTH || text.includes('\0'))) group = null;
      if (group) {
        group.hidden.push(Decoration.node(pos, pos + node.nodeSize, hidden));
        group.next = pos + node.nodeSize;
        if (text.trim() === '$$') {
          const span = render({ tex: group.tex.trim(), block: true });
          if (span) items.push(widget(group.start, span), ...group.hidden);
          group = null;
        } else group.tex += text + '\n';
      } else if (text.trim() === '$$') {
        group = { parent, start: pos + 1, next: pos + node.nodeSize, tex: '',
          hidden: [Decoration.inline(pos + 1, pos + 1 + text.length, hidden)] };
      } else if (text.includes('$')) {
        for (const match of formulas(text)) {
          const span = render(match);
          if (!span) continue;
          const start = pos + 1 + match.start;
          items.push(widget(start, span), Decoration.inline(start, pos + 1 + match.end, hidden));
        }
      }
      return false;
    });
    return DecorationSet.create(doc, items);
  }

  function schedule(instance) {
    if (!instance || !window.katex) return;
    const data = views.get(instance);
    const view = instance.wwEditor.view;
    const locked = document.body.classList.contains('reader-locked');
    clearTimeout(pending.get(instance));
    if (!locked && data?.doc) {
      data.doc = data.decorations = null;
      view.updateState(view.state);
    }
    pending.set(instance, setTimeout(() => {
      if (window.editor !== instance || !view.dom?.isConnected) return;
      if (instance.isMarkdownMode()) {
        const preview = view.dom.closest('.tab-surface')?.querySelector('.toastui-editor-md-preview');
        renderPreview(preview, instance.getMarkdown());
      } else if (locked && data && data.doc !== view.state.doc) {
        const source = instance.sourceState.snapshot().text;
        if (!source.includes('$')) return;
        data.decorations = decorate(view.state.doc, source, data.pmView);
        data.doc = view.state.doc;
        view.updateState(view.state);
      }
    }, 40));
  }

  return { schedule, plugin, renderPreview };
})();
