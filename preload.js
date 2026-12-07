const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nativeAPI', {
  // 文件读写
  readFile: (filePath) => ipcRenderer.invoke('file:read', filePath),
  writeFile: (filePath, data) => ipcRenderer.invoke('file:write', filePath, data),

  // 文件对话框
  openFileDialog: () => ipcRenderer.invoke('dialog:openFile'),
  saveFileDialog: () => ipcRenderer.invoke('dialog:saveFile'),

  // 配置读写
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (key, value) => ipcRenderer.invoke('config:set', key, value),

  // 窗口控制
  showMainWindow: () => ipcRenderer.invoke('window:showMain'),
  hideMainWindow: () => ipcRenderer.invoke('window:hideMain'),
  quitApp: () => ipcRenderer.invoke('window:quit'),
  moveFloatingWindow: (dx, dy) => ipcRenderer.invoke('window:moveFloating', dx, dy),

  // 备份
  setDataFile: (filePath) => ipcRenderer.invoke('backup:setDataFile', filePath),
  getBackupList: () => ipcRenderer.invoke('backup:getList'),
  restoreBackup: (backupPath) => ipcRenderer.invoke('backup:restore', backupPath),

  // 今日任务悬浮面板
  getTodayTasks: () => ipcRenderer.invoke('today:get'),
  mutateTodayTask: (m) => ipcRenderer.send('today:mutate', m),
  pushTodayTasks: (data) => ipcRenderer.send('today:push', data),
  onTodayUpdate: (callback) => ipcRenderer.on('today:update', (event, data) => callback(data)),
  onTodayMutate: (callback) => ipcRenderer.on('today:mutate', (event, m) => callback(m)),
  expandFloating: () => ipcRenderer.invoke('float:expand'),
  collapseFloating: () => ipcRenderer.invoke('float:collapse'),
  pinFloating: (pinned) => ipcRenderer.send('float:pin', pinned),
  popupFloatMenu: () => ipcRenderer.send('float:contextmenu'),
  hideFloating: () => ipcRenderer.send('float:hide'),
  dragEndFloating: () => ipcRenderer.invoke('float:dragend'),
  dockExpandFloating: () => ipcRenderer.invoke('float:dock-expand'),
  dockCollapseFloating: () => ipcRenderer.invoke('float:dock-collapse'),
  onFloatState: (callback) => ipcRenderer.on('float:state', (event, s) => callback(s)),

  // MCP 工具调用桥（主进程 → 渲染进程执行 → 回传结果）
  onMcpCall: (callback) => ipcRenderer.on('mcp:call', (event, payload) => callback(payload)),
  sendMcpResult: (res) => ipcRenderer.send('mcp:result', res),

  // 监听来自主进程的调用
  onShowMain: (callback) => ipcRenderer.on('show-main', callback),
  onMenuOpenFile: (callback) => ipcRenderer.on('menu:openFile', (event, filePath) => callback(filePath)),
  onMenuNewFile: (callback) => ipcRenderer.on('menu:newFile', (event, filePath) => callback(filePath)),

  // 自动更新
  checkForUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  getUpdateStatus: () => ipcRenderer.invoke('update:getStatus'),
  getVersion: () => ipcRenderer.invoke('update:getVersion'),
  onUpdateStatus: (callback) => {
    ipcRenderer.on('update:status', (event, status) => callback(status));
    return () => ipcRenderer.removeAllListeners('update:status');
  }
});