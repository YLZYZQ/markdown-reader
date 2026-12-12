'use strict';

// Toast UI 3.2 uses a sequence of top-level paragraphs for the editable
// lines of a Markdown paragraph. Keep the original line delimiters on those
// nodes so undo, redo and text edits all use the same ProseMirror history.
window.LineEditing = (() => {
  const fragments = new WeakMap();
  const delimiter = 'data-md-line-break';
  const headingGap = 'data-md-heading-gap';
  const isBr = (node) => node?.type === 'htmlInline' && /^<br\s*\/?>$/i.test(node.literal);
  const isBody = (state) => state.stack.length === 2 && state.top().type === state.schema.nodes.paragraph;
  const isParagraph = (node) => node?.type.name === 'paragraph';
  const lineAttrs = (value) => value === '\n' ? null : { htmlAttrs: { [delimiter]: value } };

  function splitLine(state, value) {
    const marks = state.marks;
    state.closeNode();
    state.openNode(state.schema.nodes.paragraph, lineAttrs(value));
    state.marks = marks;
  }

  // The built-in frontMatter option adds a global parser rule, affecting
  // later editors even when disabled. Keep this adaptation instance-local.
  function installHeaderParser(mark) {
    const parse = mark.parseRange;
    mark.parseRange = function (start, end, from, to) {
      const lines = this.getLineTexts();
      const count = window.yamlHeaderLength(lines);
      if (!count || from > count) return parse.call(this, start, end, from, to);

      // Reparse from the first body line if the header is edited. Keep the
      // original line numbers and the original source editor text intact.
      const root = this.getRootNode();
      const result = parse.call(this, root.firstChild, root.lastChild, count + 1, lines.length);
      const header = new root.constructor('frontMatter', [[1, 1], [count, 3]]);
      header.open = false;
      header.literal = lines.slice(0, count).join('\n');
      result.newNodes.unshift(header);
      return result;
    };
  }

  function installHeader(editor, initialValue) {
    const mark = editor.toastMark;
    installHeaderParser(mark);
    const writers = editor.convertor.toMdConvertors.nodeTypeConvertors;
    const original = writers.frontMatter;
    writers.frontMatter = (state, info) => {
      original(state, info);
      const first = mark.getRootNode().firstChild;
      if (!info.index && info.parent.childCount > 1 && first?.type === 'frontMatter' && first.next) {
        const gap = first.next.sourcepos[0][0] - first.sourcepos[1][0];
        if (gap > 0 && gap !== 2) state.flushClose(gap);
      }
    };
    if (window.yamlHeaderLength(mark.getLineTexts())) editor.mdEditor.setMarkdown(initialValue, false);
  }

  function installReader(editor) {
    const readers = editor.convertor.toWwConvertors;
    const { paragraph, heading, softbreak, htmlInline } = readers;
    const lines = () => (fragments.get(editor) || editor.toastMark).getLineTexts();
    // A Markdown parser omits blank lines at both edges and creates only
    // one separator for an arbitrary run of blank lines between paragraphs.
    readers.document = (state, node, { entering }) => {
      const source = lines();
      if (entering) {
        for (let i = 0; i < source.length && source[i] === ''; i++) {
          state.addNode(state.schema.nodes.paragraph);
        }
      } else if (node.firstChild) {
        let i = source.length;
        while (i && source[i - 1] === '') i--;
        for (; i < source.length; i++) {
          const spaces = source[i - 1]?.match(/ +$/)?.[0] || '';
          state.addNode(state.schema.nodes.paragraph, lineAttrs(spaces + '\n'));
        }
      }
    };
    readers.paragraph = readers.heading = (state, node, context) => {
      const read = node.type === 'paragraph' ? paragraph : heading;
      if (!context.entering || node.parent.type !== 'document' ||
          !['paragraph', 'heading'].includes(node.prev?.type)) return read(state, node, context);
      const end = node.prev.sourcepos[1][0];
      const gap = node.sourcepos[0][0] - end;
      if (node.type === 'paragraph' && node.prev.type === 'paragraph') {
        const spaces = lines()[end - 1]?.match(/ +$/)?.[0] || '';
        for (let n = 1; n < gap; n++) {
          state.addNode(state.schema.nodes.paragraph, n === 1 ? lineAttrs(spaces + '\n') : null);
        }
        state.openNode(state.schema.nodes.paragraph);
      } else {
        // Headings already have visual margins. Keep their source spacing
        // without inserting surplus editable rows around every heading.
        read(state, node, context);
        if (gap > 0 && gap !== 2) {
          const block = state.top();
          block.attrs = { ...block.attrs, htmlAttrs: { ...block.attrs?.htmlAttrs, [headingGap]: gap } };
        }
      }
    };
    readers.linebreak = (state, node) => {
      if (state.top().type !== state.schema.nodes.paragraph) return;
      const line = lines()[node.sourcepos[0][0] - 1];
      const marker = line?.match(/(?: {2,}|\\)$/)?.[0] || '  ';
      splitLine(state, marker + '\n');
    };
    readers.htmlInline = (state, node, context) => {
      if (!isBody(state) || !isBr(node)) return htmlInline(state, node, context);
      splitLine(state, node.literal + (node.next?.type === 'softbreak' ? '\n' : ''));
    };
    readers.softbreak = (state, node, context) => {
      if (!isBody(state)) return softbreak(state, node, context);
      const line = lines()[node.sourcepos[0][0] - 1];
      if (!isBr(node.prev)) splitLine(state, line?.endsWith(' ') ? ' \n' : '\n');
    };
  }

  function installWriter(editor) {
    const writers = editor.convertor.toMdConvertors.nodeTypeConvertors;
    const { paragraph, heading } = writers;
    writers.paragraph = writers.heading = (state, info) => {
      const { node, parent, index } = info;
      const write = isParagraph(node) ? paragraph : heading;
      // Retain the native list / quote prefix on the next line. Table cells
      // have separate HTML handling and never pass through this branch.
      if (!state.stopNewline && isParagraph(node) && ['listItem', 'blockQuote'].includes(parent.type.name)) {
        const separator = parent.maybeChild(index + 1)?.attrs.htmlAttrs?.[delimiter];
        if (separator && node.childCount) {
          state.convertInline(node);
          state.write(separator);
          return;
        }
      }
      if (parent.type.name !== 'doc' || state.stopNewline) return write(state, info);
      const prev = parent.maybeChild(index - 1);
      const gap = node.attrs.htmlAttrs?.[headingGap];
      if (gap && (prev?.type.name === 'heading' || (isParagraph(prev) && !isParagraph(node)))) {
        state.flushClose(gap);
      }
      if (!isParagraph(node)) return heading(state, info);
      const next = parent.maybeChild(index + 1);
      if (isParagraph(prev)) {
        state.write(node.attrs.htmlAttrs?.[delimiter] || '\n');
      } else if (prev && !node.childCount) {
        state.flushClose(1);
      }
      state.convertInline(node);
      if (next && !isParagraph(next)) state.closeBlock(node);
    };
  }

  function installKeyboard(view) {
    view.dom.addEventListener('keydown', (event) => {
      if (!view.editable || !['Enter', 'Backspace'].includes(event.key) ||
          event.defaultPrevented || event.ctrlKey || event.metaKey ||
          event.altKey || event.isComposing || event.keyCode === 229 || view.composing) return;
      const { $from, $to } = view.state.selection;
      if ($from.depth !== 1 || !$from.sameParent($to) || !isParagraph($from.parent)) return;
      if (event.key === 'Backspace') {
        // The default command drops an empty preceding node entirely,
        // along with the hard break that should stay after the join.
        if ($from.pos !== $to.pos || $from.parentOffset || !$from.index(0)) return;
        const previous = view.state.doc.child($from.index(0) - 1);
        if (!isParagraph(previous) || previous.childCount || !previous.attrs.htmlAttrs?.[delimiter]) return;
        event.preventDefault();
        event.stopPropagation();
        view.dispatch(view.state.tr.join($from.before()).scrollIntoView());
        return;
      }
      // The native split inherits the current paragraph's attributes. A
      // normal Enter immediately after a hard break must start a soft line.
      if (!event.shiftKey && !$from.parent.attrs.htmlAttrs?.[delimiter]) return;
      const tr = view.state.tr.deleteSelection();
      const hard = event.shiftKey && $from.parentOffset > 0;
      tr.split(tr.selection.from, 1, [{
        type: view.state.schema.nodes.paragraph, attrs: lineAttrs(hard ? '  \n' : '\n')
      }]);
      event.preventDefault();
      event.stopPropagation();
      view.dispatch(tr.scrollIntoView());
    }, true);
  }

  function install(editor, initialValue) {
    // These converter maps belong to the instance. Never patch the shared
    // Toast UI prototypes or the generated bundle.
    installHeader(editor, initialValue);
    installReader(editor);
    installWriter(editor);
    const view = editor.wwEditor.view;
    installKeyboard(view);
    if (editor.isWysiwygMode() && initialValue) {
      const doc = /(?:\n|<br\s*\/?>)/i.test(initialValue)
        ? editor.convertor.toWysiwygModel(editor.toastMark.getRootNode())
        : view.state.doc;
      // Start with a clean history. Otherwise an immediate first edit can
      // coalesce with Toast UI's initial setMarkdown and undo the whole file.
      view.updateState(view.state.constructor.create({ doc, plugins: view.state.plugins }));
    }
  }

  // Parse a clipboard fragment in isolation. The active source editor and
  // its selection, history and change notifications remain untouched.
  function parseFragment(editor, text) {
    const header = text.startsWith('---\n') && window.yamlHeaderLength(text.split('\n'));
    const options = { ...editor.toastMark.parser.options, frontMatter: false };
    const mark = new editor.toastMark.constructor(header ? '' : text, options);
    fragments.set(editor, mark);
    try {
      if (header) {
        installHeaderParser(mark);
        mark.editMarkdown([1, 1], [1, 1], text);
      }
      return editor.convertor.toWysiwygModel(mark.getRootNode());
    } finally {
      fragments.delete(editor);
      // ToastMark indexes every AST node globally. Release just this fragment
      // from the leaves up. removeAllNode() would break other tabs' previews.
      const root = mark.getRootNode();
      let node = root;
      while (node.firstChild || node !== root) {
        if (node.firstChild) node = node.firstChild;
        else {
          const parent = node.parent;
          mark.replaceRangeNodes(node, node, []);
          node = parent;
        }
      }
    }
  }

  return { install, parseFragment };
})();
