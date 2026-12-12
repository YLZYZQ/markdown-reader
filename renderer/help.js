'use strict';

(function () {
  const body = document.body;
  const navButtons = new Map([
    ['guide', document.getElementById('btn-guide')],
    ['about', document.getElementById('btn-about')]
  ]);
  const sections = new Map([
    ['guide', document.getElementById('guide')],
    ['about', document.getElementById('about')]
  ]);
  let systemTheme = 'light';
  let themePreference = 'system';
  let language = 'zh-CN';

  const HELP_TEXT = {
    'zh-CN': {
      asideAria: '帮助分区',
      guide: '操作说明',
      about: '关于应用',
      openSource: '开源许可',
      guideEyebrow: '操作说明',
      guideTitle: '让 Markdown 读起来更舒服',
      guideIntro: '从打开文件到长文阅读、编辑导出，这里按实际使用顺序整理了常用操作。快捷键以 Windows 菜单显示为准。',
      quickAria: '最快开始方式',
      quickTitle: '双击 .md 文件',
      quickSub: '或拖入窗口、按 Ctrl+O 打开',
      guideSections: [
        ['打开与多窗口', [
          ['打开文档', '双击 .md 文件、拖入窗口，或按 <kbd>Ctrl</kbd>+<kbd>O</kbd>。'],
          ['标签页', '<kbd>Ctrl</kbd>+<kbd>N</kbd> 新建，<kbd>Ctrl</kbd>+<kbd>Tab</kbd> 切换，<kbd>Ctrl</kbd>+<kbd>W</kbd> 关闭。拖动可排序，按中键可关闭。'],
          ['设置', '点右上角“…”或按 <kbd>Ctrl</kbd>+<kbd>,</kbd> 打开设置。窗口顶部的菜单栏默认显示。'],
          ['阅读和编辑', '双击文件默认先阅读，按 <kbd>F6</kbd> 切换编辑。直接启动应用会尝试恢复主窗口的文档标签。'],
          ['并行阅读', '从资源管理器打开不同文件会创建新窗口；同一文档重复打开会聚焦既有窗口。'],
          ['新建空白窗口', '<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>N</kbd>。']
        ]],
        ['浏览与导航', [
          ['快速打开', '<kbd>Ctrl</kbd>+<kbd>P</kbd> 输入部分文件名，按 Enter 打开。<kbd>Ctrl</kbd>+<kbd>D</kbd> 收藏当前文档。'],
          ['资料库', '点击左下角资料库或拖入文件夹，固定项目、搜索正文或返回上次阅读的文件。'],
          ['文件侧边栏', '按 <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd> 收起或展开，点击同目录文件切换。'],
          ['目录层级', '点击文件夹进入；左上角返回按钮回到上一级，刷新按钮重新读取目录。'],
          ['大纲', '按 <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd> 打开，点击标题跳转，当前章节自动高亮。'],
          ['阅读进度', '重开时恢复最近的阅读进度。用 <kbd>Alt</kbd>+<kbd>←</kbd> 或 <kbd>→</kbd> 回退或前进。'],
          ['目录搜索', '<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> 搜索当前文档所在目录与子目录，按 Enter 打开第一项。']
        ]],
        ['阅读体验', [
          ['主题', '<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>T</kbd> 循环浅色、奶油白和暗色，也可跟随系统。'],
          ['界面语言', '在“视图 → 界面语言”中切换中文 / English，偏好会自动保存。'],
          ['排版', '点 Aa 调整字号、宽度、行距和段后间距，也可显示空行标记或开启只读模式。'],
          ['专注模式', '<kbd>F8</kbd> 进入，只保留当前段落清晰可读，<kbd>Esc</kbd> 退出。'],
          ['缩放', '<kbd>Ctrl</kbd>+滚轮、<kbd>Ctrl</kbd>+<kbd>=</kbd>、<kbd>Ctrl</kbd>+<kbd>-</kbd>，<kbd>Ctrl</kbd>+<kbd>0</kbd> 复位。']
        ]],
        ['编辑与查找', [
          ['编辑偏好', '设置里可切换粘贴方式、符号配对、选区工具栏、代码行号和自动折行。右键表格编辑行列，右键图片调整本标签的显示宽度。'],
          ['公式', '用 $...$ 写行内公式，$$...$$ 写独立公式。阅读模式、源码预览和导出支持本地渲染。'],
          ['编辑模式', '<kbd>Ctrl</kbd>+<kbd>/</kbd> 在所见即所得和 Markdown 源码间切换。'],
          ['查找', '<kbd>Ctrl</kbd>+<kbd>F</kbd> 输入即定位，<kbd>Enter</kbd>/<kbd>Shift</kbd>+<kbd>Enter</kbd> 跳转。'],
          ['替换', '<kbd>Ctrl</kbd>+<kbd>H</kbd> 展开替换，可单次或全部替换。'],
          ['图表', '双击图片或 Mermaid 图表，滚轮缩放，按 0 适应窗口，Esc 关闭。悬停代码块可复制。'],
          ['换行', '所见即所得的普通正文中，<kbd>Enter</kbd> 换行，<kbd>Shift</kbd>+<kbd>Enter</kbd> 在文字后插入 Markdown 硬换行。']
        ]],
        ['保存与输出', [
          ['保存', '<kbd>Ctrl</kbd>+<kbd>S</kbd>；另存为使用 <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>。'],
          ['自动保存', '在“查看”菜单开启；关闭前的未保存内容也有崩溃恢复保护。'],
          ['历史版本', '在“…”中查看保存前的本地版本，可对比、恢复或清除。恢复后请检查内容并保存。'],
          ['图片管理', '粘贴的图片保存在同名 .assets 文件夹。在“…”中检查缺图和未引用的图片，重命名时会保留原图。'],
          ['打印', '<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>。'],
          ['导出', '“文件 → 导出”生成 PDF 或单文件 HTML，图表一并输出。']
        ]],
        ['本地与安全', [
          ['数据位置', '文档保存在你选择的位置；偏好和最近记录保存在本机用户数据目录。'],
          ['外部修改', '文件变化时自动保存暂停。比较后确认覆盖、重新加载，或另存副本。恢复提示选“稍后处理”会保留备份。'],
          ['编码', '保留原有 UTF-8 或带 BOM 的 UTF-16 编码。混合行尾按第一个换行符统一。'],
          ['便携版', '数据随程序目录保存，适合放入 U 盘或同步盘。'],
          ['版本更新', '点右上角“更多 → 检查更新”可立即检查。“设置 → 更新”显示上次成功检查时间，可开关自动检查。发现新版时只提醒，不自动下载安装。']
        ]]
      ],
      aboutEyebrow: 'Markdown阅读器',
      aboutTitle: '专注本地阅读的 Markdown 工作台',
      aboutIntro: '面向日常笔记、技术文档和长篇书稿，把即时渲染、清晰排版、长文导航和可靠保存放进一个轻量桌面应用。',
      facts: ['版本', '界面', '数据方式', '许可证'],
      interface: '中文 / English · 浅色、奶油白、深色',
      localFirst: '本地优先',
      coreTitle: '核心体验',
      qualityTitle: '工程质量',
      core: [
        ['阅读优先', '居中正文列、可调宽度和字号、进度与阅读时间。'],
        ['长文导航', '大纲跟随章节，文件侧边栏在同一目录内切换。'],
        ['沉浸工作', '专注模式淡化无关内容，打字机模式保持光标居中。'],
        ['多窗口', '不同文件夹的文档可以同时打开，互不替换。']
      ],
      quality: [
        ['编辑可靠', '未保存保护、外部修改提醒、可选自动保存和崩溃恢复。'],
        ['输出完整', '打印、PDF 和单文件 HTML 保留图表与排版。'],
        ['来源清楚', '直接依赖、锁定版本和许可证清单随仓库维护。'],
        ['更新提示', '定时读取 GitHub 稳定发布信息，发现新版本时提醒你查看发布页。'],
        ['可验证', '阅读、搜索、链接、侧栏、帮助页和更新检查均有回归测试。']
      ],
      provenanceTitle: '开源组件',
      provenance: '本项目使用 Electron、Toast UI Editor、Mermaid 与 PrismJS 构建运行能力；体验定位接近成熟商业产品，未复制闭源商业产品代码。完整组件、版本、上游项目和许可证信息见仓库中的 <code>THIRD_PARTY_NOTICES.md</code> 与 <code>THIRD_PARTY_LICENSES.md</code>。',
      guideDocumentTitle: 'Markdown阅读器帮助',
      aboutDocumentTitle: '关于 Markdown阅读器'
    },
    'en-US': {
      asideAria: 'Help sections',
      guide: 'User Guide',
      about: 'About',
      openSource: 'Open Source',
      guideEyebrow: 'User Guide',
      guideTitle: 'Make Markdown easier to read',
      guideIntro: 'Common tasks are organized in the order you use them, from opening files to reading, editing, and exporting. Shortcuts follow the Windows menu labels.',
      quickAria: 'Fastest way to start',
      quickTitle: 'Double-click a .md file',
      quickSub: 'Or drag it into the window or press Ctrl+O',
      guideSections: [
        ['Open & Windows', [
          ['Open a document', 'Double-click a .md file, drag it into the window, or press <kbd>Ctrl</kbd>+<kbd>O</kbd>.'],
          ['Tabs', 'Use Ctrl+N to create, Ctrl+Tab to switch and Ctrl+W to close a tab. Drag tabs to reorder or middle-click to close.'],
          ['Settings', 'Use the … menu or Ctrl+, for settings. The menu bar is visible by default.'],
          ['Reading and editing', 'Files opened from Explorer start in reading mode by default. Press F6 to edit. Launching without a file restores the main window’s file tabs.'],
          ['Parallel reading', 'Opening another file from Explorer creates a new window; opening the same file focuses its existing window.'],
          ['New blank window', '<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>N</kbd>.']
        ]],
        ['Browse & Navigate', [
          ['Quick open', 'Press Ctrl+P and type part of a filename. Press Ctrl+D to add a favorite.'],
          ['Library', 'Open Library or drop a folder to pin a project. Search across files or resume the last document.'],
          ['File sidebar', 'Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd> to collapse or expand it; click a file in the same directory to switch.'],
          ['Directory levels', 'Click a folder to enter it; use the top-left back button for the parent directory and refresh to reload.'],
          ['Outline', 'Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd>, click a heading to jump, and watch the current section stay highlighted.'],
          ['Reading progress', 'Reopen a file to resume reading. Navigate files with <kbd>Alt</kbd>+<kbd>←</kbd> or <kbd>→</kbd>.'],
          ['Find in folder', '<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> searches the document folder and subfolders. Enter opens the first result.']
        ]],
        ['Reading Experience', [
          ['Theme', '<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>T</kbd> cycles Light, Cream White, and Dark; you can also follow the system.'],
          ['Interface language', 'Switch Chinese / English from “View → Interface Language”; the preference is saved automatically.'],
          ['Typography', 'Use Aa to adjust size, width, line and paragraph spacing, mark empty lines or turn on read-only mode.'],
          ['Focus mode', 'Press <kbd>F8</kbd> to keep only the current paragraph clear; press <kbd>Esc</kbd> to exit.'],
          ['Zoom', '<kbd>Ctrl</kbd>+wheel, <kbd>Ctrl</kbd>+<kbd>=</kbd>, or <kbd>Ctrl</kbd>+<kbd>-</kbd>; <kbd>Ctrl</kbd>+<kbd>0</kbd> resets.']
        ]],
        ['Edit & Find', [
          ['Editing preferences', 'Choose a paste mode, bracket pairing, selection toolbar, code wrapping and line numbers. Right-click tables to edit cells or images to adjust their width in this tab.'],
          ['Math', 'Use $...$ for inline math and $$...$$ for display math in reading mode, Markdown preview and exports.'],
          ['Editing mode', 'Press <kbd>Ctrl</kbd>+<kbd>/</kbd> to switch between WYSIWYG and Markdown source.'],
          ['Find', 'Press <kbd>Ctrl</kbd>+<kbd>F</kbd>; results locate as you type, with <kbd>Enter</kbd>/<kbd>Shift</kbd>+<kbd>Enter</kbd> navigation.'],
          ['Replace', 'Press <kbd>Ctrl</kbd>+<kbd>H</kbd> to expand replace; replace one match or all.'],
          ['Diagrams', 'Double-click an image or Mermaid diagram. Scroll to zoom, press 0 to fit or Esc to close. Hover a code block to copy it.'],
          ['Line breaks', 'In regular WYSIWYG text, <kbd>Enter</kbd> adds a line. <kbd>Shift</kbd>+<kbd>Enter</kbd> adds a Markdown hard break after text.']
        ]],
        ['Save & Output', [
          ['Save', '<kbd>Ctrl</kbd>+<kbd>S</kbd>; use <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> for Save As.'],
          ['Auto Save', 'Enable it in the View menu; unsaved content also has crash-recovery protection before shutdown.'],
          ['Version history', 'Use … to compare, restore or clear versions. Review and save after restoring.'],
          ['Images', 'Pasted images go in a matching .assets folder. Use … to check image references or rename images. The original stays on disk.'],
          ['Print', '<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>.'],
          ['Export', 'Use File → Export for PDF or single-file HTML, including diagrams.']
        ]],
        ['Local & Safety', [
          ['Data location', 'Documents stay where you save them; preferences and recent files stay in local user data.'],
          ['External changes', 'Auto-save pauses on disk changes. Compare before overwriting, reload or save a copy. Deferring recovery keeps the backup.'],
          ['Encoding', 'Keeps UTF-8 or BOM-marked UTF-16. Mixed line endings follow the first line break.'],
          ['Portable edition', 'Data stays beside the program directory, suitable for USB drives or synced folders.'],
          ['Version updates', 'Choose More options → Check for updates to check now. Settings → Updates shows the last successful check and lets you turn automatic checks on or off. The app never downloads or installs updates automatically.']
        ]]
      ],
      aboutEyebrow: 'Markdown阅读器',
      aboutTitle: 'A local-first Markdown workspace',
      aboutIntro: 'For everyday notes, technical documents, and long manuscripts, it brings instant rendering, clear typography, long-document navigation, and reliable saving into one lightweight desktop app.',
      facts: ['Version', 'Interface', 'Data', 'License'],
      interface: 'Chinese / English · Light, cream & dark',
      localFirst: 'Local first',
      coreTitle: 'Core Experience',
      qualityTitle: 'Engineering Quality',
      core: [
        ['Reading first', 'Centered body column, adjustable width and font size, progress and reading time.'],
        ['Long-document navigation', 'The outline follows sections; the file sidebar switches within the same directory.'],
        ['Immersive work', 'Focus mode fades unrelated content; typewriter mode keeps the cursor centered.'],
        ['Multiple windows', 'Documents in different folders can stay open without replacing one another.']
      ],
      quality: [
        ['Reliable editing', 'Unsaved-change protection, external-change prompts, optional auto-save, and crash recovery.'],
        ['Complete output', 'Print, PDF, and single-file HTML retain diagrams and typography.'],
        ['Clear provenance', 'Direct dependencies, locked versions, and license inventories are maintained in the repository.'],
        ['Update notices', 'Reads GitHub stable releases periodically and prompts you when a newer version is available.'],
        ['Verifiable', 'Reading, search, links, sidebar, help, and update checks have regression tests.']
      ],
      provenanceTitle: 'Open Source',
      provenance: 'This project uses Electron, Toast UI Editor, Mermaid, and PrismJS for its runtime capabilities. Its experience aims toward mature commercial quality without copying closed-source commercial product code. Full components, versions, upstream projects, and licenses are in <code>THIRD_PARTY_NOTICES.md</code> and <code>THIRD_PARTY_LICENSES.md</code>.',
      guideDocumentTitle: 'Markdown Reader Help',
      aboutDocumentTitle: 'About Markdown Reader'
    }
  };

  function currentTheme() {
    return themePreference === 'system' ? systemTheme : themePreference;
  }

  function applyTheme() {
    const theme = currentTheme();
    document.body.classList.remove('theme-light', 'theme-cream', 'theme-dark');
    body.classList.toggle('theme-light', theme === 'light');
    body.classList.toggle('theme-cream', theme === 'cream');
    body.classList.toggle('theme-dark', theme === 'dark');
  }

  function selectSection(section, shouldFocus = false) {
    const next = sections.has(section) ? section : 'guide';
    for (const [name, element] of sections) element.hidden = name !== next;
    for (const [name, button] of navButtons) {
      const active = name === next;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    }
    body.dataset.section = next;
    document.title = next === 'about'
      ? HELP_TEXT[language].aboutDocumentTitle
      : HELP_TEXT[language].guideDocumentTitle;
    if (shouldFocus) navButtons.get(next).focus();
    else document.querySelector('.help-main').scrollTop = 0;
  }

  function applyState(state) {
    if (!state) return;
    if (state.systemTheme === 'light' || state.systemTheme === 'dark') systemTheme = state.systemTheme;
    if (['system', 'light', 'cream', 'dark'].includes(state.themePreference)) {
      themePreference = state.themePreference;
    }
    if (state.version) {
      document.getElementById('help-version').textContent = `v${state.version}`;
      document.getElementById('about-version').textContent = state.version;
    }
    if (state.menuLanguage === 'zh-CN' || state.menuLanguage === 'en-US') {
      language = state.menuLanguage;
    }
    applyHelpLanguage();
    applyTheme();
  }

  function applyHelpLanguage() {
    const text = HELP_TEXT[language];
    document.title = body.dataset.section === 'about' ? text.aboutDocumentTitle : text.guideDocumentTitle;
    document.documentElement.lang = language;
    document.querySelector('.help-aside').setAttribute('aria-label', text.asideAria);
    navButtons.get('guide').textContent = text.guide;
    navButtons.get('about').textContent = text.about;
    document.getElementById('open-source-link').textContent = text.openSource;

    document.querySelector('#guide .eyebrow').textContent = text.guideEyebrow;
    document.getElementById('guide-title').textContent = text.guideTitle;
    document.querySelector('#guide .guide-header p:not(.eyebrow)').textContent = text.guideIntro;
    document.querySelector('.quick-start').setAttribute('aria-label', text.quickAria);
    document.querySelector('.quick-start strong').textContent = text.quickTitle;
    document.querySelector('.quick-start div > span:not(.quick-icon)').textContent = text.quickSub;
    document.querySelectorAll('.guide-card').forEach((card, cardIndex) => {
      const [title, rows] = text.guideSections[cardIndex];
      card.querySelector('h2').textContent = title;
      card.querySelectorAll('dl > div').forEach((row, rowIndex) => {
        const [term, description] = rows[rowIndex];
        row.querySelector('dt').textContent = term;
        row.querySelector('dd').innerHTML = description;
      });
    });

    document.querySelector('#about .eyebrow').textContent = text.aboutEyebrow;
    document.getElementById('about-title').textContent = text.aboutTitle;
    document.querySelector('.about-header > div > p:not(.eyebrow)').textContent = text.aboutIntro;
    document.querySelectorAll('.fact-strip > div > span').forEach((element, index) => {
      element.textContent = text.facts[index];
    });
    document.querySelector('.fact-strip > div:nth-child(2) strong').textContent = text.interface;
    document.querySelector('.fact-strip > div:nth-child(3) strong').textContent = text.localFirst;
    document.querySelector('.about-columns .about-block:first-child h2').textContent = text.coreTitle;
    document.querySelector('.about-columns .about-block:last-child h2').textContent = text.qualityTitle;
    document.querySelectorAll('.about-columns .about-block:first-child li').forEach((item, index) => {
      const [term, description] = text.core[index];
      item.innerHTML = `<strong>${term}</strong>: ${description}`;
    });
    document.querySelectorAll('.about-columns .about-block:last-child li').forEach((item, index) => {
      const [term, description] = text.quality[index];
      item.innerHTML = `<strong>${term}</strong>: ${description}`;
    });
    document.querySelector('.provenance h2').textContent = text.provenanceTitle;
    document.querySelector('.provenance p').innerHTML = text.provenance;
  }

  for (const [name, button] of navButtons) {
    button.addEventListener('click', () => selectSection(name));
  }

  document.getElementById('open-source-link').addEventListener('click', async (event) => {
    event.preventDefault();
    await window.api.openExternal(event.currentTarget.href);
  });

  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    selectSection('guide');
  });

  window.api.onHelpSectionChanged((state) => selectSection(state?.section));
  window.api.onHelpStateChanged(applyState);
  window.api.onSystemThemeChanged((theme) => {
    if (theme === 'light' || theme === 'dark') {
      systemTheme = theme;
      applyTheme();
    }
  });

  window.helpApi = {
    selectSection,
    getState: () => ({
      themePreference,
      language,
      systemTheme,
      renderedTheme: currentTheme(),
      activeSection: body.dataset.section,
      title: document.title
    })
  };

  selectSection('guide');
  window.api.getHelpState().then(applyState).catch(() => applyTheme());
})();
