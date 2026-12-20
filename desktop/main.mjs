/**
 * Silicon Couch desktop shell.
 *
 * The same local-first app, in a native window: Electron boots the existing
 * Node HTTP server on an ephemeral loopback port, then loads it into an
 * isolated BrowserWindow. No remote origin is ever loaded, so the Host /
 * Origin protections in src/server.mjs stay intact.
 *
 * Run in development:  npx electron desktop/main.mjs
 * Packaged build:      npm run build:win
 */
import { app, BrowserWindow, Menu, dialog, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = path.resolve(__dirname, '..');
const REPO_URL = 'https://github.com/666laonainaiguoma/silicon-couch';

let server = null;
let mainWindow = null;
let serverOrigin = null;
let dataDir = null;
let isQuitting = false;

app.setName('Silicon Couch');
if (process.env.COUCH_DESKTOP_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.COUCH_DESKTOP_USER_DATA));
}

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  app.whenReady().then(start).catch((error) => {
    console.error('[silicon-couch] desktop startup failed:', error);
    dialog.showErrorBox('硅基躺椅无法启动', String(error?.stack ?? error));
    app.quit();
  });
}

function buildMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        {
          label: '开始新访谈',
          accelerator: 'CmdOrCtrl+N',
          click: () => {
            if (mainWindow && serverOrigin) void mainWindow.loadURL(`${serverOrigin}/#/`);
          },
        },
        {
          label: '打开数据目录',
          click: () => {
            if (dataDir) void shell.openPath(dataDir);
          },
        },
        { type: 'separator' },
        { label: '退出', role: 'quit' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新载入界面' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
        ...(app.isPackaged ? [] : [{ type: 'separator' }, { role: 'toggleDevTools', label: '开发者工具' }]),
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '边界说明（首页 → 边界说明）',
          click: () => {
            if (!mainWindow) return;
            void mainWindow.webContents.executeJavaScript(
              "document.querySelector('[data-action=\"open-about\"]')?.click(); true",
            );
          },
        },
        { type: 'separator' },
        { label: 'GitHub 仓库', click: () => void shell.openExternal(REPO_URL) },
        { label: '项目 README', click: () => void shell.openExternal(`${REPO_URL}#readme`) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function start() {
  app.setAppUserModelId('com.siliconcouch.app');
  buildMenu();

  // Packaged app: %APPDATA%\Silicon Couch\data\sessions
  // Dev override: COUCH_DATA_DIR (also lets screenshots/tests stay isolated).
  dataDir = process.env.COUCH_DATA_DIR
    ? path.resolve(process.env.COUCH_DATA_DIR)
    : path.join(app.getPath('userData'), 'data');
  await mkdir(dataDir, { recursive: true });

  const serverModule = await import(pathToFileURL(path.join(APP_ROOT, 'src', 'server.mjs')).href);
  server = await serverModule.createAppServer({ dataDir });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(Number(process.env.COUCH_DESKTOP_PORT) || 0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  serverOrigin = `http://127.0.0.1:${port}`;
  console.log(`[silicon-couch] local server ${serverOrigin} · data ${dataDir}`);

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}

function createWindow() {
  const iconPath = path.join(APP_ROOT, 'build', 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 920,
    minWidth: 920,
    minHeight: 680,
    show: false,
    backgroundColor: '#f1eadc',
    title: '硅基躺椅 · Silicon Couch',
    autoHideMenuBar: true,
    ...(existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // External links (arXiv, GitHub, …) open in the system browser — never inside the app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (serverOrigin && targetUrl.startsWith(`${serverOrigin}/`)) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(targetUrl)) void shell.openExternal(targetUrl);
  });

  void mainWindow.loadURL(`${serverOrigin}/`);
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  isQuitting = true;
  if (server) {
    try {
      server.close();
    } catch {
      /* nothing to do during shutdown */
    }
    server = null;
  }
});

process.on('uncaughtException', (error) => {
  console.error('[silicon-couch] uncaught exception:', error);
  if (!isQuitting) {
    try {
      dialog.showErrorBox('硅基躺椅遇到问题', String(error?.stack ?? error));
    } catch {}
    app.quit();
  }
});
