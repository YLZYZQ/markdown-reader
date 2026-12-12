// preload：通过 contextBridge 安全暴露受限 API 给渲染进程
const { contextBridge, ipcRenderer, webUtils } = require('electron');

function on(channel, callback) {
  const listener = (_event, ...args) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('api', {
  // 文件操作
  openFile: () => ipcRenderer.invoke('file:open'),
  openPath: (filePath) => ipcRenderer.invoke('file:openPath', filePath),
  takeStartupDocument: () => ipcRenderer.invoke('startup:takeDocument'),
  notifyRendererReady: () => ipcRenderer.send('app:rendererReady'),
  libraryVisit: (filePath) => ipcRenderer.send('library:visit', filePath),
  onLibraryState: (cb) => on('library:state', cb),
  libraryPick: () => ipcRenderer.invoke('library:pick'),
  libraryUnpin: (root) => ipcRenderer.invoke('library:unpin', root),
  libraryFavorite: (filePath) => ipcRenderer.invoke('library:favorite', filePath),
  libraryScan: (request) => ipcRenderer.invoke('library:scan', request),
  libraryDrop: (() => {
    // 只有原生拖放事件带来的路径可临时作为项目目录；网页不能用任意字符串授权目录。
    const dropped = new Set();
    let reset;
    window.addEventListener('drop', (event) => {
      if (!event.isTrusted || !event.dataTransfer) return;
      dropped.clear();
      for (const file of Array.from(event.dataTransfer.files)) dropped.add(webUtils.getPathForFile(file));
      clearTimeout(reset);
      reset = setTimeout(() => dropped.clear(), 10000);
    }, true);
    return (folder) => dropped.delete(folder)
      ? ipcRenderer.invoke('library:drop', folder)
      : Promise.resolve({ notDirectory: true });
  })(),
  listDirectoryForDocument: (filePath) =>
    ipcRenderer.invoke('directory:listForDocument', filePath),
  searchDirectory: (query) => ipcRenderer.invoke('directory:search', query),
  saveFile: (filePath, content, options = {}) => ipcRenderer.invoke('file:save', filePath, content, options),
  getPathForFile: (file) => webUtils.getPathForFile(file),
  confirmReplace: () => ipcRenderer.invoke('document:confirmReplace'),
  setDocumentDirty: (dirty) => ipcRenderer.send('document:setDirty', Boolean(dirty)),
  selectTab: (id, closing) => ipcRenderer.send('tabs:select', id, Boolean(closing)),
  dropTab: id => ipcRenderer.send('tabs:drop', id),
  finishTabs: (discarded) => ipcRenderer.send('tabs:finish', discarded),
  activateDocument: (filePath) => ipcRenderer.send('document:activate', filePath),
  closeAfterSave: () => ipcRenderer.send('window:closeAfterSave'),
  stopWatchingDocument: () => ipcRenderer.send('document:stopWatching'),
  getSystemTheme: () => ipcRenderer.invoke('theme:getSystem'),
  getPreferences: () => ipcRenderer.invoke('prefs:getAll'),
  onUpdateState: (cb) => on('updates:state', cb),
  checkForUpdates: () => ipcRenderer.invoke('updates:check'),
  getHelpState: () => ipcRenderer.invoke('help:getState'),
  setPreference: (patch) => ipcRenderer.send('prefs:set', patch),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),

  // 崩溃恢复备份
  writeBackup: (session) => ipcRenderer.send('backup:write', session),
  clearBackup: () => ipcRenderer.send('backup:clear'),
  takeBackup: () => ipcRenderer.invoke('backup:take'),
  confirmBackupRestore: (info) => ipcRenderer.invoke('backup:confirmRestore', info),

  // 最近打开
  getRecentDocuments: () => ipcRenderer.invoke('recent:get'),
  listVersions: (doc) => ipcRenderer.invoke('personal:versions', doc),
  readVersion: (doc, id) => ipcRenderer.invoke('personal:version', doc, id),
  clearVersions: (doc, all) => ipcRenderer.invoke('personal:clearVersions', doc, all),
  listAssets: (doc, sources) => ipcRenderer.invoke('personal:assets', doc, sources),
  renameAsset: (doc, src, name) => ipcRenderer.invoke('personal:renameAsset', doc, src, name),

  // 打印与导出（渲染进程传当前 markdown 快照与建议保存路径）
  printDocument: (markdown) => ipcRenderer.invoke('print:document', markdown),
  exportDocument: (format, markdown, suggestedPath) =>
    ipcRenderer.invoke('export:document', format, markdown, suggestedPath),

  // Toast UI addImageBlobHook 用：传 ArrayBuffer 给主进程存盘
  saveImageBlob: (mdFilePath, fileName, arrayBuffer) =>
    ipcRenderer.invoke('image:saveBlob', mdFilePath, fileName, arrayBuffer),

  // 菜单事件监听
  onMenuOpen: (cb) => on('menu:open', cb),
  onMenuSave: (cb) => on('menu:save', cb),
  onMenuSaveAs: (cb) => on('menu:saveAs', cb),
  onMenuToggleTheme: (cb) => on('menu:toggleTheme', cb),
  onEditorCommand: (cb) => on('editor:command', cb),
  onSaveBeforeClose: (cb) => on('document:saveBeforeClose', cb),
  onSystemOpenDocument: (cb) => on('system:openDocument', cb),

  // 系统主题变化
  onSystemThemeChanged: (cb) => on('theme:systemChanged', cb),
  onHelpStateChanged: (cb) => on('help:stateChanged', cb),
  onHelpSectionChanged: (cb) => on('help:showSection', cb),
  onZoomLevelChanged: (cb) => on('zoom:levelChanged', cb),

  // 文件被外部程序修改
  onFileExternalChanged: (cb) => on('file:externalChanged', cb)
});
