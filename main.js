const { app, BrowserWindow, ipcMain, dialog, Tray, Menu, nativeImage, screen } = require('electron');
const { autoUpdater } = require('electron-updater');
const { randomUUID } = require('crypto');
const { startMcpServer } = require('./mcp-server');
const path = require('path');
const fs = require('fs');

// ===== 自动更新 =====
autoUpdater.logger = console;
autoUpdater.autoDownload = true;        // 自动下载，不弹确认框

let updateStatus = { state: 'idle' }; // idle | checking | downloading | downloaded | error

function sendUpdateStatus() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update:status', updateStatus);
  }
}

autoUpdater.on('checking-for-update', () => {
  updateStatus = { state: 'checking' };
  sendUpdateStatus();
});

autoUpdater.on('update-available', (info) => {
  updateStatus = { state: 'downloading', version: info.version };
  sendUpdateStatus();
});

autoUpdater.on('download-progress', (progress) => {
  updateStatus = {
    state: 'downloading',
    version: updateStatus.version,
    percent: Math.floor(progress.percent),
    speed: progress.bytesPerSecond
  };
  sendUpdateStatus();
});

autoUpdater.on('update-downloaded', (info) => {
  updateStatus = { state: 'downloaded', version: info.version };
  sendUpdateStatus();
  // 托盘通知
  if (tray) {
    tray.displayBalloon({
      title: 'Note 工具',
      content: `新版本 ${info.version} 已就绪，点击"立即重启"安装更新`,
      iconType: 'info'
    });
  }
});

autoUpdater.on('error', (err) => {
  updateStatus = { state: 'error', message: err.message };
  sendUpdateStatus();
});

autoUpdater.on('update-not-available', () => {
  updateStatus = { state: 'idle' };
  sendUpdateStatus();
});

// ===== 自定义中文菜单 =====
function createAppMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '打开数据文件', accelerator: 'CmdOrCtrl+O', click: async () => {
          const result = await dialog.showOpenDialog(mainWindow, {
            title: '打开数据文件',
            filters: [{ name: 'JSON 文件', extensions: ['json'] }, { name: '所有文件', extensions: ['*'] }],
            properties: ['openFile']
          });
          if (!result.canceled && result.filePaths.length > 0 && mainWindow) {
            mainWindow.webContents.send('menu:openFile', result.filePaths[0]);
          }
        }},
        { label: '新建数据文件', accelerator: 'CmdOrCtrl+N', click: async () => {
          const result = await dialog.showSaveDialog(mainWindow, {
            title: '创建新数据文件',
            defaultPath: 'note-data.json',
            filters: [{ name: 'JSON 文件', extensions: ['json'] }, { name: '所有文件', extensions: ['*'] }]
          });
          if (!result.canceled && mainWindow) {
            mainWindow.webContents.send('menu:newFile', result.filePath);
          }
        }},
        { type: 'separator' },
        { label: '退出', accelerator: 'CmdOrCtrl+Q', click: () => quitApp() }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', accelerator: 'CmdOrCtrl+Z', role: 'undo' },
        { label: '重做', accelerator: 'Shift+CmdOrCtrl+Z', role: 'redo' },
        { type: 'separator' },
        { label: '剪切', accelerator: 'CmdOrCtrl+X', role: 'cut' },
        { label: '复制', accelerator: 'CmdOrCtrl+C', role: 'copy' },
        { label: '粘贴', accelerator: 'CmdOrCtrl+V', role: 'paste' },
        { label: '全选', accelerator: 'CmdOrCtrl+A', role: 'selectAll' }
      ]
    },
    {
      label: '视图',
      submenu: [
        { label: '重新加载', accelerator: 'CmdOrCtrl+R', role: 'reload' },
        { label: '强制重新加载', accelerator: 'Shift+CmdOrCtrl+R', role: 'forceReload' },
        { label: '开发者工具', accelerator: 'F12', role: 'toggleDevTools' },
        { type: 'separator' },
        { label: '放大', accelerator: 'CmdOrCtrl+=', role: 'zoomIn' },
        { label: '缩小', accelerator: 'CmdOrCtrl+-', role: 'zoomOut' },
        { label: '重置缩放', accelerator: 'CmdOrCtrl+0', role: 'resetZoom' },
        { type: 'separator' },
        { label: '全屏', accelerator: 'F11', role: 'togglefullscreen' }
      ]
    },
    {
      label: '帮助',
      submenu: [
        { label: '检查更新', click: () => {
          updateStatus = { state: 'checking' };
          sendUpdateStatus();
          autoUpdater.checkForUpdates();
        }},
        { type: 'separator' },
        { label: '关于 Note 工具', click: () => {
          dialog.showMessageBox(mainWindow, {
            type: 'info',
            title: '关于 Note 工具',
            message: `Note 工具 v${app.getVersion()}`,
            detail: '工作计划与复盘工具\n\n支持周计划、日计划、挨骂记录、事故记录、随手记五大模块。'
          });
        }}
      ]
    }
  ];

  // macOS 需要特殊处理
  if (process.platform === 'darwin') {
    template.unshift({
      label: app.getName(),
      submenu: [
        { label: '关于 Note 工具', role: 'about' },
        { type: 'separator' },
        { label: '隐藏', role: 'hide' },
        { label: '隐藏其他', role: 'hideOthers' },
        { label: '显示全部', role: 'unhide' },
        { type: 'separator' },
        { label: '退出', role: 'quit' }
      ]
    });
  }

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

// ===== 配置管理 =====
let configPath = null;
function getConfigPath() {
  if (!configPath) {
    configPath = path.join(app.getPath('userData'), 'config.json');
  }
  return configPath;
}

function loadConfig() {
  try {
    if (fs.existsSync(getConfigPath())) {
      return JSON.parse(fs.readFileSync(getConfigPath(), 'utf-8'));
    }
  } catch (e) {
    console.error('读取配置文件失败:', e);
  }
  return {};
}

function saveConfig(config) {
  try {
    fs.writeFileSync(getConfigPath(), JSON.stringify(config, null, 2), 'utf-8');
  } catch (e) {
    console.error('保存配置文件失败:', e);
  }
}

// ===== 自动备份 =====
const BACKUP_DIR = path.join(app.getPath('userData'), 'backups');
const MAX_BACKUPS = 5;
const BACKUP_INTERVAL = 30 * 60 * 1000; // 30分钟

let backupTimer = null;
let currentDataFile = null;

function ensureBackupDir() {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }
}

function performBackup() {
  if (!currentDataFile || !fs.existsSync(currentDataFile)) return;
  ensureBackupDir();

  const now = new Date();
  const ts = `${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}_${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}${String(now.getSeconds()).padStart(2,'0')}`;
  const baseName = path.basename(currentDataFile, '.json');
  const backupPath = path.join(BACKUP_DIR, `${baseName}_${ts}.json`);

  try {
    fs.copyFileSync(currentDataFile, backupPath);

    // 清理旧备份，只保留最近 MAX_BACKUPS 份
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.endsWith('.json'))
      .map(f => ({ name: f, path: path.join(BACKUP_DIR, f), mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtime }))
      .sort((a, b) => b.mtime - a.mtime);

    while (files.length > MAX_BACKUPS) {
      fs.unlinkSync(files.pop().path);
    }
  } catch (e) {
    console.error('自动备份失败:', e);
  }
}

function startBackupTimer() {
  if (backupTimer) clearInterval(backupTimer);
  backupTimer = setInterval(performBackup, BACKUP_INTERVAL);
}

// ===== 托盘图标（优先使用 assets/icon.png，失败时回退到程序化生成） =====
function createTrayIconImage() {
  try {
    const img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png'));
    if (!img.isEmpty()) return img.resize({ width: 16, height: 16 });
  } catch (e) {}
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  const cx = 7.5, cy = 7.5, r = 6.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const dx = x - cx, dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist <= r) {
        buf[i] = 108;     // R
        buf[i + 1] = 92;  // G
        buf[i + 2] = 231; // B
        buf[i + 3] = 255; // A
      }
    }
  }
  return nativeImage.createFromBuffer(buf, { width: size, height: size });
}

// ===== 窗口管理 =====
let mainWindow = null;
let floatingWindow = null;
let tray = null;
let isQuitting = false;

function createFloatingWindow() {
  const config = loadConfig();
  const floatX = config.floatX;
  const floatY = config.floatY;
  // 恢复停靠状态
  floatDock = ['top', 'bottom', 'left', 'right'].includes(config.floatDock) ? config.floatDock : null;
  const initSize = floatDock ? dockSize(floatDock) : { w: FLOAT_SIZE, h: FLOAT_SIZE };

  floatingWindow = new BrowserWindow({
    width: initSize.w,
    height: initSize.h,
    x: floatX,
    y: floatY,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  floatingWindow.loadFile(path.join(__dirname, 'renderer', 'floating.html'));
  floatingWindow.setVisibleOnAllWorkspaces(true);

  // 启动时若处于停靠态：吸附到对应屏幕边缘并通知渲染进程
  floatingWindow.webContents.on('did-finish-load', () => {
    if (floatDock && floatingWindow && !floatingWindow.isDestroyed()) {
      const b = floatingWindow.getBounds();
      const wa = floatWorkArea(b);
      floatingWindow.setBounds(dockBounds(floatDock, b, wa));
      sendFloatState('dock');
    }
  });

  floatingWindow.on('closed', () => {
    floatingWindow = null;
    floatExpanded = false;
    if (tray) tray.setContextMenu(buildTrayMenu());
  });

  // 面板展开且未钉住时失焦自动收起（停靠态由悬停逻辑管理，不走 blur）
  floatingWindow.on('blur', () => {
    if (floatExpanded && !floatPinned && !floatDock) collapseFloatingWindow();
  });
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 500,
    title: 'Note 工具',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'note.html'));

  // 启动优化：窗口就绪后立即显示，减少白屏等待
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // 关闭窗口 → 最小化到托盘
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
      saveFloatingPosition();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function buildTrayMenu() {
  const floatingVisible = !!(floatingWindow && !floatingWindow.isDestroyed());
  return Menu.buildFromTemplate([
    { label: '📋 显示主窗口', click: () => showMainWindow() },
    { label: '🙈 隐藏主窗口', click: () => { if (mainWindow) mainWindow.hide(); } },
    { type: 'separator' },
    { label: floatingVisible ? '📌 隐藏悬浮图标' : '📌 显示悬浮图标', click: () => {
        if (floatingWindow && !floatingWindow.isDestroyed()) {
          setFloatVisible(false);
          floatingWindow.close();
          floatingWindow = null;
        } else {
          setFloatVisible(true);
          createFloatingWindow();
        }
        if (tray) tray.setContextMenu(buildTrayMenu());
      }
    },
    { type: 'separator' },
    { label: '🚪 退出程序', click: () => quitApp() }
  ]);
}

function createTray() {
  const icon = createTrayIconImage();
  tray = new Tray(icon);
  tray.setToolTip('Note 工具');
  tray.setContextMenu(buildTrayMenu());
  tray.on('double-click', () => showMainWindow());
}

function showMainWindow() {
  if (!mainWindow) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function saveFloatingPosition() {
  if (floatingWindow && !floatingWindow.isDestroyed()) {
    const bounds = floatingWindow.getBounds();
    const config = loadConfig();
    config.floatX = bounds.x;
    config.floatY = bounds.y;
    config.floatDock = floatDock;
    saveConfig(config);
  }
}

function setFloatVisible(v) {
  const config = loadConfig();
  config.floatVisible = !!v;
  saveConfig(config);
}

// 隐藏悬浮图标（用户主动）：记住状态，重启不再自动显示
ipcMain.on('float:hide', () => {
  setFloatVisible(false);
  if (floatingWindow && !floatingWindow.isDestroyed()) { floatingWindow.close(); floatingWindow = null; }
  if (tray) tray.setContextMenu(buildTrayMenu());
});

function quitApp() {
  isQuitting = true;
  try {
    if (backupTimer) { clearInterval(backupTimer); backupTimer = null; }
    saveFloatingPosition();
    if (currentDataFile && fs.existsSync(currentDataFile)) performBackup();
    if (mcpHandle) { mcpHandle.close(); mcpHandle = null; }
    if (tray) { tray.destroy(); tray = null; }
    BrowserWindow.getAllWindows().forEach(win => { if (!win.isDestroyed()) win.destroy(); });
  } catch (e) {
    console.error('退出清理失败:', e);
  }
  // 同步强制结束主进程，确保托盘/主窗/悬浮窗不残留（不要用 setTimeout + app.exit，可能执行不到）
  process.exit(0);
}

// ===== 应用生命周期 =====
app.whenReady().then(() => {
  createAppMenu();
  createMainWindow();
  createTray();
  startBackupTimer();

  // 悬浮图标：上次退出时可见则自动恢复（含停靠状态）
  if (loadConfig().floatVisible) createFloatingWindow();

  // MCP 服务（AI 操作接口）
  startMcpServer({ callRenderer: mcpCallRenderer })
    .then(h => { mcpHandle = h; })
    .catch(e => console.error('MCP 服务启动失败:', e));

  // 启动 5 秒后自动检查更新（避免影响启动速度）
  setTimeout(() => {
    autoUpdater.checkForUpdates();
  }, 5000);
});

app.on('window-all-closed', () => {
  if (isQuitting) app.exit(0);
  // 不退出，因为有托盘
});

app.on('activate', () => {
  showMainWindow();
});

app.on('before-quit', () => {
  isQuitting = true;
  if (mcpHandle) { mcpHandle.close(); mcpHandle = null; }
  if (backupTimer) clearInterval(backupTimer);
  // 退出前保存一次备份
  if (currentDataFile && fs.existsSync(currentDataFile)) {
    performBackup();
  }
});

app.on('second-instance', () => {
  showMainWindow();
});

// ===== IPC 处理 =====
// 文件读取
ipcMain.handle('file:read', async (event, filePath) => {
  try {
    const data = fs.readFileSync(filePath, 'utf-8');
    return { success: true, data };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// 文件写入
ipcMain.handle('file:write', async (event, filePath, data) => {
  try {
    fs.writeFileSync(filePath, data, 'utf-8');
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// 打开文件对话框
ipcMain.handle('dialog:openFile', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '打开数据文件',
    filters: [
      { name: 'JSON 文件', extensions: ['json'] },
      { name: '所有文件', extensions: ['*'] }
    ],
    properties: ['openFile']
  });

  if (result.canceled || result.filePaths.length === 0) {
    return { success: false, canceled: true };
  }
  return { success: true, filePath: result.filePaths[0] };
});

// 保存文件对话框
ipcMain.handle('dialog:saveFile', async () => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '创建新数据文件',
    defaultPath: 'note-data.json',
    filters: [
      { name: 'JSON 文件', extensions: ['json'] },
      { name: '所有文件', extensions: ['*'] }
    ]
  });

  if (result.canceled) {
    return { success: false, canceled: true };
  }
  return { success: true, filePath: result.filePath };
});

// 读取配置
ipcMain.handle('config:get', () => {
  return loadConfig();
});

// 保存配置
ipcMain.handle('config:set', (event, key, value) => {
  const config = loadConfig();
  config[key] = value;
  saveConfig(config);
  return { success: true };
});

// 窗口控制
ipcMain.handle('window:showMain', () => {
  showMainWindow();
  return { success: true };
});

ipcMain.handle('window:hideMain', () => {
  if (mainWindow) mainWindow.hide();
  return { success: true };
});

ipcMain.handle('window:quit', () => {
  quitApp();
  return { success: true };
});

ipcMain.handle('window:moveFloating', (event, dx, dy) => {
  if (floatingWindow && !floatingWindow.isDestroyed()) {
    const bounds = floatingWindow.getBounds();
    floatingWindow.setBounds({ x: bounds.x + dx, y: bounds.y + dy, width: bounds.width, height: bounds.height });
  }
  return { success: true };
});

// ===== 今日任务悬浮面板（四态：icon ⇄ panel ⇄ dock →hover→ dock-panel） =====
let todayTasksCache = { date: null, tasks: [], noCycle: false };
let floatExpanded = false;
let floatPinned = false;
let floatDock = null;          // null | 'top' | 'bottom'
let floatDockExpanded = false; // 停靠态下悬停展开的临时面板
const FLOAT_SIZE = 84;
const PANEL_W = 320;
const PANEL_H = 480;
const DOCK_W = 140;
const DOCK_H = 16;
const DOCK_VW = 16;
const DOCK_VH = 140;
const DOCK_DIST = 10;

function floatWorkArea(b) {
  return screen.getDisplayNearestPoint({ x: b.x + Math.round(b.width / 2), y: b.y + Math.round(b.height / 2) }).workArea;
}

function isVerticalDock(edge) { return edge === 'left' || edge === 'right'; }

function dockSize(edge) {
  return isVerticalDock(edge) ? { w: DOCK_VW, h: DOCK_VH } : { w: DOCK_W, h: DOCK_H };
}

function clampNum(v, lo, hi) { return Math.min(Math.max(v, lo), hi); }

// 停靠小条的贴边位置（四边通用）
function dockBounds(edge, b, wa) {
  const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
  if (edge === 'top') return { x: clampNum(cx - DOCK_W / 2, wa.x, wa.x + wa.width - DOCK_W), y: wa.y, width: DOCK_W, height: DOCK_H };
  if (edge === 'bottom') return { x: clampNum(cx - DOCK_W / 2, wa.x, wa.x + wa.width - DOCK_W), y: wa.y + wa.height - DOCK_H, width: DOCK_W, height: DOCK_H };
  if (edge === 'left') return { x: wa.x, y: clampNum(cy - DOCK_VH / 2, wa.y, wa.y + wa.height - DOCK_VH), width: DOCK_VW, height: DOCK_VH };
  return { x: wa.x + wa.width - DOCK_VW, y: clampNum(cy - DOCK_VH / 2, wa.y, wa.y + wa.height - DOCK_VH), width: DOCK_VW, height: DOCK_VH };
}

// 停靠态展开面板的位置：贴哪边就从哪边向内展开，避免被任务栏遮挡
function dockPanelBounds(edge, b, wa) {
  const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
  const x = edge === 'left' ? wa.x
    : edge === 'right' ? wa.x + wa.width - PANEL_W
    : clampNum(cx - PANEL_W / 2, wa.x, wa.x + wa.width - PANEL_W);
  const y = edge === 'top' ? wa.y
    : edge === 'bottom' ? wa.y + wa.height - PANEL_H
    : clampNum(cy - PANEL_H / 2, wa.y, wa.y + wa.height - PANEL_H);
  return { x, y, width: PANEL_W, height: PANEL_H };
}

function sendFloatState(mode) {
  if (floatingWindow && !floatingWindow.isDestroyed()) {
    floatingWindow.webContents.send('float:state', { mode, edge: floatDock });
  }
}

function expandFloatingWindow() {
  if (!floatingWindow || floatingWindow.isDestroyed()) return;
  const b = floatingWindow.getBounds();
  const wa = floatWorkArea(b);
  if (floatDock) {
    floatExpanded = true;
    floatDockExpanded = true;
    floatingWindow.setBounds(dockPanelBounds(floatDock, b, wa));
    sendFloatState('dock-panel');
    return;
  }
  let x = b.x, y = b.y;
  if (x + PANEL_W > wa.x + wa.width) x = wa.x + wa.width - PANEL_W;
  if (y + PANEL_H > wa.y + wa.height) y = wa.y + wa.height - PANEL_H;
  if (x < wa.x) x = wa.x;
  if (y < wa.y) y = wa.y;
  floatExpanded = true;
  floatingWindow.setBounds({ x, y, width: PANEL_W, height: PANEL_H });
  sendFloatState('panel');
}

function collapseFloatingWindow() {
  if (!floatingWindow || floatingWindow.isDestroyed()) return;
  if (floatDock) { dockCollapseFloating(true); return; } // 停靠态下手动收起 → 回到小条（无视 pin）
  const b = floatingWindow.getBounds();
  floatExpanded = false;
  floatPinned = false;
  floatingWindow.setBounds({ x: b.x, y: b.y, width: FLOAT_SIZE, height: FLOAT_SIZE });
  sendFloatState('icon');
  saveFloatingPosition();
}

// ===== 边缘停靠（四边） =====
function dockFloating(edge) {
  if (!floatingWindow || floatingWindow.isDestroyed()) return;
  const b = floatingWindow.getBounds();
  const wa = floatWorkArea(b);
  floatDock = edge;
  floatExpanded = false;
  floatDockExpanded = false;
  floatPinned = false;
  floatingWindow.setBounds(dockBounds(edge, b, wa));
  sendFloatState('dock');
  saveFloatingPosition();
}

function dockExpandFloating() {
  if (!floatDock || !floatingWindow || floatingWindow.isDestroyed()) return;
  const b = floatingWindow.getBounds();
  const wa = floatWorkArea(b);
  floatDockExpanded = true;
  floatingWindow.setBounds(dockPanelBounds(floatDock, b, wa));
  sendFloatState('dock-panel');
}

function dockCollapseFloating(force) {
  if (!floatDock || !floatingWindow || floatingWindow.isDestroyed()) return;
  if (floatPinned && !force) return; // 钉住时不自动收起
  const b = floatingWindow.getBounds();
  const wa = floatWorkArea(b);
  floatDockExpanded = false;
  floatingWindow.setBounds(dockBounds(floatDock, b, wa));
  sendFloatState('dock');
}

// 拖拽结束判定（渲染进程 mouseup 时调用，天然规避 setBounds 自触发 moved 的坑）
ipcMain.handle('float:dragend', () => {
  if (!floatingWindow || floatingWindow.isDestroyed()) return { success: true };
  // 兔子图标形态不参与收放：拖到边缘也只是移动位置
  if (!floatExpanded && !floatDock) {
    saveFloatingPosition();
    return { success: true };
  }
  const b = floatingWindow.getBounds();
  const wa = floatWorkArea(b);
  const nearTop = b.y - wa.y <= DOCK_DIST;
  const nearBottom = (wa.y + wa.height) - (b.y + b.height) <= DOCK_DIST;
  const nearLeft = b.x - wa.x <= DOCK_DIST;
  const nearRight = (wa.x + wa.width) - (b.x + b.width) <= DOCK_DIST;
  if (nearTop) dockFloating('top');
  else if (nearBottom) dockFloating('bottom');
  else if (nearLeft) dockFloating('left');
  else if (nearRight) dockFloating('right');
  else if (floatDock) {
    // 拖离边缘 >10px → 解除停靠，恢复普通展开面板
    floatDock = null;
    floatDockExpanded = false;
    floatExpanded = true;
    const x = clampNum(b.x, wa.x, wa.x + wa.width - PANEL_W);
    const y = clampNum(b.y, wa.y, wa.y + wa.height - PANEL_H);
    floatingWindow.setBounds({ x, y, width: PANEL_W, height: PANEL_H });
    sendFloatState('panel');
    saveFloatingPosition();
  } else {
    saveFloatingPosition();
  }
  return { success: true };
});

ipcMain.handle('float:dock-expand', () => { dockExpandFloating(); return { success: true }; });
ipcMain.handle('float:dock-collapse', () => { dockCollapseFloating(false); return { success: true }; });

// 钉住状态：钉住时失焦不自动收起
ipcMain.on('float:pin', (event, pinned) => {
  floatPinned = !!pinned;
});

// 悬浮图标右键：原生菜单（不受 56px 窗口尺寸限制）
ipcMain.on('float:contextmenu', () => {
  if (!floatingWindow || floatingWindow.isDestroyed()) return;
  const menu = Menu.buildFromTemplate([
    { label: '📋 打开主窗口', click: () => showMainWindow() },
    { label: '🙈 隐藏此图标', click: () => {
        setFloatVisible(false);
        if (floatingWindow) { floatingWindow.close(); floatingWindow = null; }
        if (tray) tray.setContextMenu(buildTrayMenu());
      }
    },
    { type: 'separator' },
    { label: '🚪 退出程序', click: () => quitApp() }
  ]);
  menu.popup({ window: floatingWindow });
});

// 主窗口渲染进程推送今日任务（数据变化的唯一源头）
ipcMain.on('today:push', (event, data) => {
  todayTasksCache = data;
  if (floatingWindow && !floatingWindow.isDestroyed()) {
    floatingWindow.webContents.send('today:update', todayTasksCache);
  }
});

ipcMain.handle('today:get', () => todayTasksCache);

// 悬浮面板的操作转发给主窗口渲染进程执行
ipcMain.on('today:mutate', (event, mutation) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('today:mutate', mutation);
  }
});

ipcMain.handle('float:expand', () => { expandFloatingWindow(); return { success: true }; });
ipcMain.handle('float:collapse', () => { collapseFloatingWindow(); return { success: true }; });

// ===== MCP 服务：工具调用桥（HTTP → 渲染进程执行 → 回传） =====
let mcpHandle = null;
const pendingMcpCalls = new Map();

function mcpCallRenderer(tool, args) {
  return new Promise((resolve, reject) => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return reject(new Error('主窗口不可用（应用可能正在退出）'));
    }
    const reqId = randomUUID();
    const timer = setTimeout(() => {
      pendingMcpCalls.delete(reqId);
      reject(new Error('渲染进程响应超时'));
    }, 10000);
    pendingMcpCalls.set(reqId, { resolve, reject, timer });
    mainWindow.webContents.send('mcp:call', { reqId, tool, args });
  });
}

ipcMain.on('mcp:result', (event, { reqId, ok, data, error }) => {
  const p = pendingMcpCalls.get(reqId);
  if (!p) return;
  clearTimeout(p.timer);
  pendingMcpCalls.delete(reqId);
  if (ok) p.resolve(data); else p.reject(new Error(error || '未知错误'));
});

// 备份相关
ipcMain.handle('backup:setDataFile', (event, filePath) => {
  currentDataFile = filePath;
  if (filePath && fs.existsSync(filePath)) {
    performBackup();
  }
  return { success: true };
});

ipcMain.handle('backup:getList', () => {
  ensureBackupDir();
  try {
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.endsWith('.json'))
      .map(f => {
        const fp = path.join(BACKUP_DIR, f);
        const stat = fs.statSync(fp);
        return { name: f, path: fp, size: stat.size, mtime: stat.mtime.toISOString() };
      })
      .sort((a, b) => b.mtime.localeCompare(a.mtime));
    return { success: true, files };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('backup:restore', async (event, backupPath) => {
  if (!currentDataFile) {
    return { success: false, error: '没有当前数据文件' };
  }
  try {
    fs.copyFileSync(backupPath, currentDataFile);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ===== 更新相关 IPC =====
ipcMain.handle('update:check', () => {
  autoUpdater.checkForUpdates();
  return { success: true };
});

ipcMain.handle('update:install', () => {
  // 立即退出并安装更新
  isQuitting = true;
  autoUpdater.quitAndInstall();
  return { success: true };
});

ipcMain.handle('update:getStatus', () => {
  return updateStatus;
});

ipcMain.handle('update:getVersion', () => {
  return app.getVersion();
});