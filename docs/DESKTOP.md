# Windows 桌面版与安装向导

Silicon Couch 的桌面版是一个 **Electron 原生窗口**：它不需要浏览器标签页，也不用先安装 Node.js，下载 `Silicon-Couch-<version>-Setup.exe` 后按安装向导走完即可使用。

## 下载与安装

1. 打开 [GitHub Releases](https://github.com/666laonainaiguoma/silicon-couch/releases/latest)，下载 `Silicon-Couch-<version>-Setup.exe`（Windows x64）。
2. 双击运行 NSIS 安装向导。
3. 选择安装模式（仅为当前用户，或为这台电脑的所有用户）与安装目录。默认为当前用户安装，不需要管理员权限；选择「所有用户」或系统受保护目录会触发 UAC。
4. 向导会创建桌面与开始菜单快捷方式「硅基躺椅」。安装完成后可直接运行。
5. 在 Windows 的「已安装的应用」里可以卸载。**卸载默认不会删除访谈记录**（`deleteAppDataOnUninstall: false`）。

安装包目前没有代码签名，Windows SmartScreen 可能显示「未知发布者」。发布页会给出安装包的 SHA-256；你也可以选择从源码构建。

## 桌面版和网页版的关系

- 用的是同一套 `src/` 内核和 `public/` 界面；桌面版只是多了一个窗口和安装器。
- `desktop/main.mjs` 在启动时调用 `createAppServer()`，让它在 `127.0.0.1` 的**随机本地端口**上监听，再用 `BrowserWindow.loadURL()` 打开 `http://127.0.0.1:<port>/`。
- 页面只加载这个回环地址；`Host` / `Origin` 校验保持启用。
- 外部链接（arXiv、GitHub 等）由 `shell.openExternal` 交给系统默认浏览器，不在应用窗口里打开。
- Electron 安全设置：`nodeIntegration: false`、`contextIsolation: true`、`sandbox: true`，不使用 preload；渲染进程没有 Node 权限。CSP 与网页版一致。
- 原生菜单（默认隐藏，按 `Alt` 可显示）有「文件 → 开始新访谈 / 打开数据目录 / 退出」、「编辑」常规快捷键、「视图」缩放与全屏；开发模式额外显示开发者工具。
- 同一时间只允许一个实例运行；第二个实例会聚焦已有窗口。

## 数据在哪里

| 环境 | 路径 |
| --- | --- |
| 安装版 / 构建版（Windows） | `%APPDATA%\Silicon Couch\data\sessions\*.json` |
| 网页版 | `仓库目录\data\sessions\*.json` |
| 覆盖（开发/测试） | `COUCH_DATA_DIR` 环境变量；`COUCH_DESKTOP_USER_DATA` 可覆盖 Electron userData 目录 |

「文件 → 打开数据目录」会打开实际的数据目录（即包含 `sessions` 的文件夹）。会话是明文 JSON（逐字稿、分数、报告），界面里可删除。API Key 不在这些文件中，也不会出现在安装包或导出的报告里。

## 从源码开发与构建

需要 Node.js 22+（开发环境用 26 测试）。

```bash
npm ci                 # 安装 Electron / electron-builder 两个开发依赖
npm test               # 仍是无依赖的 node:test 测试
npm run desktop        # 直接打开 Electron 窗口，使用仓库里的 src + public
npm run build:win:dir  # 只生成 release/win-unpacked，不制作安装包
npm run build:win      # 生成 release/Silicon-Couch-<version>-Setup.exe
```

在受限环境（或本机 `%LOCALAPPDATA%` 不可写）里可以给 Electron/electron-builder 指定可写缓存：

```powershell
$env:LOCALAPPDATA = "$PWD\.cache-localappdata"
$env:TEMP = "$PWD\.tmp-electron"
$env:ELECTRON_BUILDER_CACHE = "$PWD\.tmp-desktop-build\electron-builder-cache"
$env:ELECTRON_CACHE = "$PWD\.tmp-desktop-build\electron-cache"
$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
npm run build:win
```

**首次安装 Electron 二进制**：部分 npm 版本会因脚本策略跳过 `electron` 的 postinstall（`node_modules/electron/dist/electron.exe` 不存在）。此时运行 `node node_modules/electron/install.js` 手动下载 runtime。

### 打包配置要点

- `electron-builder.yml`：
  - `productName: Silicon Couch`、`appId: com.siliconcouch.app`
  - `win.target: nsis`，`arch: x64`，`icon: build/icon.ico`
  - 只把 `desktop/`、`src/`、`public/`、`package.json`、`LICENSE`、`README.md`、`docs/PROTOCOL.md` 放进 asar；开发依赖与源码文档不打包。
  - `nsis.oneClick: false`、`allowToChangeInstallationDirectory: true`、`perMachine: false`、`createDesktopShortcut / createStartMenuShortcut: true`。
  - `installerSidebar` 是 `build/installerSidebar.bmp`（164×314），显示品牌侧栏；`installerIcon` 是 `build/icon.ico`。
  - `deleteAppDataOnUninstall: false`，卸载时保留用户数据。
- 图标：`build/icon.svg` → `build/icon.png`（512×512，透明角）→ Pillow 生成多尺寸 `build/icon.ico`（16–256）。`favicon.svg` 是网页版的简化版。
- 安装包产物在 `release/`（已 `.gitignore`，不提交二进制到 git；通过 GitHub Releases 分发）。

## 卸载与清理

- 设置 → 应用 → 已安装的应用 → 卸载；或运行安装目录下的 `Uninstall SiliconCouch.exe`。
- 卸载程序会移除程序文件与快捷方式；若想彻底清除访谈记录，请手动删除 `%APPDATA%\Silicon Couch\data`（或界面中逐条删除）。
- 安装与卸载测试可用 `/S` 静默参数；建议加 `--currentuser` 并把 `/D=<目录>` 放最后，避免误写入真实用户目录。

## 已知限制

- 目前仅发布 **Windows x64** 安装包；未做 macOS / Linux 打包与签名。Electron 代码本身是跨平台的，但需自行添加平台 target 与签名。
- **未签名**：Windows Defender SmartScreen 可能弹出警告；没有自动更新机制。
- 桌面版的浏览器内核随 Electron 一起打包（约 100+ MB 安装包），因此比 Node 网页版体积大。
- 没有视觉回归测试框架；发布前用 CDP 对真实 Electron 窗口跑过 `is-ready`、provider 选项、离线演示全流程与安装版实机启动。
