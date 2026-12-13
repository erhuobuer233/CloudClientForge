// CloudClientForge GUI —— 主进程
//
// 这是个「外壳」：界面负责收集参数、展示日志；真正的生成逻辑还是根目录的 forge.ps1，
// 这样 CLI 和 GUI 共用同一套实现，不会出现两份逻辑对不上的情况。
//
// 打包成单文件时，exe 里跑的是缓存目录里的副本，所以「forge 根目录」通过启动器
// 传进来的环境变量 CLOUDFORGE_HOME 定位（见 _build/launcher-gui.cs）。

const {
  app,
  BrowserWindow,
  ipcMain,
  shell,
  dialog,
  screen,
  Menu,
  Tray,
  nativeImage,
  session,
  net,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn, execFile, execFileSync } = require('node:child_process');
const https = require('node:https');

const PRODUCT = 'CloudClientForge';
const APP_DIR = path.join(__dirname, '..');
const APP_VERSION = app.getVersion();

// 单实例：重复双击 exe 时聚焦已有窗口，而不是再开一个（以前会叠出好几个一样的窗口）
// （自测钩子下跳过，方便在应用已经开着的时候跑）
const singleInstance = process.env.CCF_DURATION_SELFTEST ? true : app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showLauncherWindow();
  });
}

let mainWindow = null;
let child = null;

// ---------------------------------------------------------------- 定位 forge 根目录

function findForgeRoot() {
  const candidates = [];
  if (process.env.CLOUDFORGE_HOME) candidates.push(process.env.CLOUDFORGE_HOME);
  candidates.push(path.dirname(process.execPath));
  candidates.push(APP_DIR);
  candidates.push(path.join(APP_DIR, '..', '..', '..'));

  for (const base of candidates) {
    try {
      const p = path.resolve(base);
      if (fs.existsSync(path.join(p, 'forge.ps1'))) return p;
    } catch (_) {
      /* 忽略 */
    }
  }
  return null;
}

let forgeRoot = null;

function forgeInfo() {
  const root = forgeRoot;
  if (!root) {
    return { ok: false, root: null, appVersion: APP_VERSION, toolchain: false, electron: null };
  }
  const tcElectron = path.join(root, 'toolchain', 'node_modules', 'electron', 'package.json');
  const tcElectronExe = path.join(root, 'toolchain', 'node_modules', 'electron', 'dist', 'electron.exe');
  let electron = null;
  try {
    electron = JSON.parse(fs.readFileSync(tcElectron, 'utf8')).version || null;
  } catch (_) {
    electron = null;
  }
  const electronRuntime = fs.existsSync(tcElectronExe);
  return {
    ok: true,
    root,
    appVersion: APP_VERSION,
    toolchain: !!electron,
    electron,
    electronRuntime,
    templates: fs.existsSync(path.join(root, 'lib', 'template', 'main.js')),
  };
}

// ---------------------------------------------------------------- 窗口

function createWindow() {
  // 按屏幕可用区域自适应，1366×768 这类小屏也不会超出
  const area = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(1060, Math.max(880, area.width - 40));
  const height = Math.min(780, Math.max(600, area.height - 40));

  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 860,
    minHeight: 600,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    roundedCorners: true,
    hasShadow: true,
    resizable: true,
    title: PRODUCT + ' 生成客户端',
    icon: path.join(APP_DIR, 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'ui', 'index.html'));

  mainWindow.once('ready-to-show', () => mainWindow.show());

  // 开发自测：设了 CLOUDFORGE_AUTOTEST=<url> 时自动填表并点「生成」（正常使用不会触发）
  if (process.env.CLOUDFORGE_AUTOTEST) {
    setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const url = process.env.CLOUDFORGE_AUTOTEST;
      const out = process.env.CLOUDFORGE_AUTOTEST_OUT || '';
      mainWindow.webContents
        .executeJavaScript(
          `(() => {
             const u = document.getElementById('url');
             u.value = ${JSON.stringify(url)};
             u.dispatchEvent(new Event('input'));
             const o = document.getElementById('out');
             if (o) o.value = ${JSON.stringify(out)};
             document.getElementById('btnGenerate').click();
             return true;
           })()`,
          true
        )
        .catch(() => {});
    }, 1800);
  }
  mainWindow.on('close', (e) => {
    if (tray && !app.isQuitting) {
      e.preventDefault();
      hideToTray(mainWindow);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    killChild();
  });
}

function killChild() {
  if (!child) return;
  try {
    child.kill();
  } catch (_) {}
  child = null;
}

// ---------------------------------------------------------------- 启动器窗口 / 托盘

let launcherWindow = null;
let tray = null;

/** 启动器是主窗口：双击 exe / 第二次启动 / 托盘点击都聚焦它 */
/**
 * 收起到托盘：窗口如果是最小化状态，先 restore 再 hide。
 * 直接 hide 一个最小化的窗口会留下"任务栏按钮还在但点了没反应"的状态（用户反馈的卡住）。
 */
function hideToTray(win) {
  if (!win || win.isDestroyed()) return;
  try {
    if (win.isMinimized()) win.restore();
  } catch (_) {}
  win.hide();
  try {
    win.setSkipTaskbar(true);
  } catch (_) {}
}

/** 从托盘/二次启动恢复窗口：无论是否"最小化"都先 restore */
function showFromTray(win) {
  if (!win || win.isDestroyed()) return;
  try {
    win.setSkipTaskbar(false);
  } catch (_) {}
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function showLauncherWindow() {
  if (!launcherWindow || launcherWindow.isDestroyed()) {
    createLauncherWindow();
    return;
  }
  showFromTray(launcherWindow);
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  showFromTray(mainWindow);
}

/** 独立的小启动面板：不生成也能当「游戏启动器」用 */
function createLauncherWindow() {
  if (launcherWindow && !launcherWindow.isDestroyed()) {
    showFromTray(launcherWindow);
    return;
  }

  launcherWindow = new BrowserWindow({
    width: 520,
    height: 660,
    minWidth: 420,
    minHeight: 460,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    roundedCorners: true,
    hasShadow: true,
    resizable: true,
    title: 'CloudClientForge',
    icon: path.join(APP_DIR, 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  launcherWindow.loadFile(path.join(__dirname, 'ui', 'launcher.html'));
  launcherWindow.once('ready-to-show', () => launcherWindow.show());
  launcherWindow.on('close', (e) => {
    if (tray && !app.isQuitting) {
      e.preventDefault();
      hideToTray(launcherWindow);
    }
  });
  launcherWindow.on('closed', () => {
    launcherWindow = null;
  });
}

function createTray() {
  try {
    const iconPath = path.join(APP_DIR, 'assets', 'icon.ico');
    tray = new Tray(iconPath);
    tray.setToolTip('CloudClientForge');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '打开启动器', click: () => showLauncherWindow() },
        { label: '生成客户端', click: () => showMainWindow() },
        { type: 'separator' },
        { label: '退出', click: () => { app.isQuitting = true; app.quit(); } },
      ])
    );
    tray.on('click', () => showLauncherWindow());
    tray.on('double-click', () => showMainWindow());
  } catch (_) {
    tray = null; // 托盘不可用不影响主流程
  }
}

// ---------------------------------------------------------------- 设置

function settingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
  } catch (_) {
    return {};
  }
}

function writeSettings(obj) {
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(obj, null, 2), 'utf8');
  } catch (_) {}
}

// ---------------------------------------------------------------- 生成任务

function buildArgs(opts) {
  const args = [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    path.join(forgeRoot, 'forge.ps1'),
    '-Url',
    String(opts.url || '').trim(),
  ];
  const add = (flag, value) => {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      args.push(flag, String(value).trim());
    }
  };
  add('-Name', opts.name);
  add('-DisplayName', opts.displayName);
  add('-Out', opts.out);
  add('-IconUrl', opts.iconUrl);
  add('-ProbeSelectors', opts.probe);
  if (opts.allowUrls) add('-AllowUrls', opts.allowUrls);
  if (opts.inAppUrls) add('-InAppUrls', opts.inAppUrls);
  if (opts.shortcuts) args.push('-Shortcuts');
  if (opts.skipZip) args.push('-SkipZip');
  if (opts.skipBuild) args.push('-SkipBuild');
  if (opts.force) args.push('-Force');
  return args;
}

function startForge(opts, event) {
  if (child) {
    event.sender.send('forge:log', { line: '[GUI] 已经有一个生成任务在跑。', kind: 'warn' });
    return { ok: false, error: 'busy' };
  }
  if (!forgeRoot) {
    return { ok: false, error: '找不到 forge.ps1（请把 CloudClientForge.exe 放在 CloudClientForge 目录里）' };
  }
  if (!opts || !opts.url || !/^https?:\/\/|^[\w.-]+\.[a-z]{2,}/i.test(String(opts.url).trim())) {
    return { ok: false, error: '请输入正确的网址（例如 https://xxx.com/cloudgame）' };
  }

  const args = buildArgs(opts);
  const sender = event.sender;

  child = spawn('powershell.exe', args, {
    cwd: forgeRoot,
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '' },
  });

  let buf = '';
  const flush = (chunk) => {
    buf += chunk;
    const parts = buf.split(/\r?\n/);
    buf = parts.pop();
    for (const line of parts) {
      if (sender.isDestroyed()) return;
      sender.send('forge:log', { line });
    }
  };

  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', flush);
  child.stderr.on('data', flush);

  child.on('error', (err) => {
    if (!sender.isDestroyed()) sender.send('forge:log', { line: '[GUI] 启动 PowerShell 失败：' + err.message });
  });

  child.on('close', (code) => {
    if (buf.trim()) {
      for (const line of buf.split(/\r?\n/)) {
        if (!sender.isDestroyed()) sender.send('forge:log', { line });
      }
      buf = '';
    }
    child = null;
    if (!sender.isDestroyed()) sender.send('forge:exit', { code });
  });

  return { ok: true };
}

// ---------------------------------------------------------------- 已生成的客户端（启动器）

// 更新时 forge 会先把 Cloudgame\<域名>\ 整个删掉再重建，这期间扫描结果里没有它。
// 用最后一次扫描的快照把「正在更新」的客户端补回列表，这样启动器怎么刷新、
// 甚至关掉窗口重新打开，卡片都不会消失。
const clientCache = new Map();     // exePath -> 上一次扫描到的 item
const updatingPaths = new Set();   // 正在排队 / 更新中的 exePath

// 更新锁：放在客户端目录旁边（Cloudgame\<host>.ccf-updating），
// 即使程序被关掉再打开，也知道某个客户端正在更新，可以照样显示占位卡片。
const UPDATE_LOCK_EXT = '.ccf-updating';
// 正常更新 30~120 秒；超过这个时间、而且进程也不在了，就当它已经结束
const UPDATE_LOCK_TTL = 5 * 60 * 1000;

function updateLockFile(dir) {
  return dir + UPDATE_LOCK_EXT;
}

/** pid 还活着吗（pid 可能被复用，所以还要配合超时判断） */
function isPidAlive(pid) {
  const n = Number(pid);
  if (!n || n <= 0) return true; // 记录里没有 pid 时只能靠超时
  try {
    process.kill(n, 0);
    return true;
  } catch (err) {
    return !!(err && err.code === 'EPERM');
  }
}

/** 读取 Cloudgame\*.ccf-updating；顺手清掉已经完成 / 进程已退出 / 超时的锁 */
function collectUpdateLocks(root) {
  const active = new Map(); // dir -> meta
  let files = [];
  try {
    files = fs.readdirSync(root);
  } catch (_) {
    return active;
  }
  for (const f of files) {
    if (!f.endsWith(UPDATE_LOCK_EXT)) continue;
    const host = f.slice(0, -UPDATE_LOCK_EXT.length);
    const dir = path.join(root, host);
    const file = path.join(root, f);
    let meta = {};
    try {
      meta = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (_) {}
    const startedAt = Number(meta.startedAt) || 0;
    let finished = false;
    try {
      // 新 exe 的时间戳晚于「开始更新」→ 这次更新已经把文件换好了
      if (meta.exePath && fs.existsSync(meta.exePath)) {
        if (fs.statSync(meta.exePath).mtimeMs > startedAt) finished = true;
      }
    } catch (_) {}
    const dead = !isPidAlive(meta.pid);
    if (finished || dead || !startedAt || Date.now() - startedAt > UPDATE_LOCK_TTL) {
      try {
        fs.rmSync(file, { force: true });
      } catch (_) {}
      continue;
    }
    active.set(dir, { ...meta, host, dir, file });
  }
  return active;
}

/** 扫描 <forgeRoot>\Cloudgame\<host>\*.exe，返回可启动的客户端列表 */
function listClients() {
  if (!forgeRoot) return [];
  const root = path.join(forgeRoot, 'Cloudgame');
  let hosts = [];
  try {
    // .ccf-new-* / .ccf-old-* 是 forge 的临时目录，别当成客户端
    hosts = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.ccf-'));
  } catch (_) {
    return [];
  }

  const locks = collectUpdateLocks(root);

  const items = [];
  for (const h of hosts) {
    const dir = path.join(root, h.name);
    let files = [];
    try {
      files = fs.readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.exe'));
    } catch (_) {
      continue;
    }
    for (const f of files) {
      const exePath = path.join(dir, f);
      let st = null;
      try {
        st = fs.statSync(exePath);
      } catch (_) {
        st = null;
      }
      let icon = null;
      try {
        const iconFile = path.join(dir, 'app', 'assets', 'icon.png');
        if (fs.existsSync(iconFile)) {
          icon = 'data:image/png;base64,' + fs.readFileSync(iconFile).toString('base64');
        }
      } catch (_) {
        icon = null;
      }
      // 这个客户端是谁生成的、哪个版本、用的哪个网址（都能从生成物里读出来）
      let clientVersion = null;
      try {
        const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
        const m = readme.match(/forge\.ps1 \(v(\d+\.\d+\.\d+)\)/);
        if (m) clientVersion = m[1];
      } catch (_) {}
      if (!clientVersion) {
        try {
          const changelog = fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8');
          const m = changelog.match(/CloudClientForge v(\d+\.\d+\.\d+) 生成/);
          if (m) clientVersion = m[1];
        } catch (_) {}
      }

      let url = null;
      let displayName = null;
      try {
        const src = fs.readFileSync(path.join(dir, 'app', 'src', 'main.js'), 'utf8');
        const mu = src.match(/const CLOUD_URL = '([^']+)'/);
        if (mu) url = mu[1];
        const md = src.match(/const DISPLAY_NAME = '((?:\\.|[^'\\])*)'/);
        if (md) displayName = md[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\');
      } catch (_) {}

      const item = {
        host: h.name,
        name: f.replace(/\.exe$/i, ''),
        displayName,
        exePath,
        dir,
        size: st ? st.size : 0,
        mtime: st ? st.mtimeMs : 0,
        icon,
        clientVersion,
        url,
        outdated: !clientVersion || clientVersion !== APP_VERSION,
        canUpdate: !!url,
      };
      clientCache.set(exePath, item);
      items.push(item);
    }
  }

  // 正在更新的客户端：即使目录已被删掉，也用缓存 / 锁的信息补一条，界面保持原样
  const updatingDirs = new Set(locks.keys());
  for (const p of updatingPaths) updatingDirs.add(path.dirname(p));

  for (const it of items) {
    const lock = locks.get(it.dir);
    if (updatingPaths.has(it.exePath) || updatingDirs.has(it.dir) || lock) {
      it.updating = true;
      it.updatingPercent = lock ? Number(lock.percent) || 0 : 0;
    }
  }

  for (const p of updatingPaths) {
    if (!items.some((it) => it.exePath === p)) {
      const cached = clientCache.get(p);
      if (cached) items.push({ ...cached, updating: true, updatingPercent: 0 });
    }
  }

  // 程序重启后（updatingPaths 已清空）靠磁盘上的锁补占位卡片
  for (const [dir, meta] of locks) {
    if (items.some((it) => it.dir === dir)) continue;
    const name = meta.name || path.basename(dir);
    items.push({
      host: meta.host || path.basename(dir),
      name,
      exePath: meta.exePath || path.join(dir, name + '.exe'),
      dir,
      size: 0,
      mtime: Number(meta.startedAt) || 0,
      icon: null,
      clientVersion: meta.clientVersion || null,
      url: meta.url || null,
      outdated: true,
      canUpdate: !!meta.url,
      updating: true,
      updatingPercent: Number(meta.percent) || 0,
      placeholder: true,
    });
  }

  items.sort((a, b) => b.mtime - a.mtime);
  return items;
}

// ---------------------------------------------------------------- IPC

ipcMain.handle('gui:info', () => {
  forgeRoot = forgeRoot || findForgeRoot();
  return forgeInfo();
});

ipcMain.handle('gui:settings', () => readSettings());
ipcMain.handle('gui:save-settings', (_e, obj) => {
  writeSettings(obj || {});
  return true;
});

ipcMain.handle('forge:start', (event, opts) => startForge(opts, event));

ipcMain.handle('forge:cancel', () => {
  if (!child) return false;
  const pid = child.pid;
  killChild();
  if (pid) {
    try {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
    } catch (_) {}
  }
  return true;
});

ipcMain.handle('gui:pick-dir', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: '选择输出目录',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle('gui:list-clients', () => listClients());

ipcMain.handle('gui:open-launcher', () => {
  showLauncherWindow();
  return true;
});

function cmpVersion(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

/** 跑一个命令拿版本号（失败返回 null，不抛错） */
function probeVersion(file, args) {
  return new Promise((resolve) => {
    try {
      execFile(
        file,
        args,
        { windowsHide: true, timeout: 6000, env: { ...process.env } },
        (err, stdout) => resolve(err ? null : String(stdout || '').trim().split(/\r?\n/)[0] || null)
      );
    } catch (_) {
      resolve(null);
    }
  });
}

ipcMain.handle('gui:check-node', async () => {
  const shell = process.env.ComSpec || 'cmd.exe';
  const node = await probeVersion('node', ['--version']);
  const npm = node
    ? await probeVersion(shell, ['/d', '/s', '/c', 'npm --version'])
    : null;

  const minNode = '22.12';
  let reason = null;
  if (!node) reason = 'node-missing';
  else if (!npm) reason = 'npm-missing';
  else {
    const v = node.replace(/^v/i, '').replace(/[^0-9.].*$/, '');
    const parts = v.split('.').map((n) => parseInt(n, 10) || 0);
    const major = parts[0] || 0;
    const minor = parts[1] || 0;
    if (major < 22 || (major === 22 && minor < 12)) reason = 'node-too-old';
  }

  return { ok: !reason, node, npm, minNode, reason };
});

// ---------------------------------------------------------------- 自更新（下载 -> 校验 -> 覆盖 -> 重启）

const UPDATE_ROOT = path.join(app.getPath('userData'), 'update');
let updateAbort = null;
let updateCanceled = false;
let updateWorkDir = null;

/** 中止所有在途下载请求（「取消下载」用） */
function killActiveDownloads() {
  const list = updateAbort;
  if (!list) return 0;
  let n = 0;
  for (const req of list.slice()) {
    try {
      if (typeof req.abort === 'function') req.abort();
      if (typeof req.destroy === 'function') req.destroy();
      n += 1;
    } catch (_) {
      /* 忽略 */
    }
  }
  return n;
}

/**
 * 用 Electron 的 net 模块下载：它走 Chromium 的网络栈，会**跟随系统代理 / PAC**。
 * 之前的 node https.get 完全不看系统代理，所以「开不开代理下载速度一样」。
 */
function netDownload(url, destFile, onProgress) {
  return new Promise((resolve, reject) => {
    let req;
    try {
      req = net.request({ url, redirect: 'follow' });
    } catch (err) {
      return reject(err);
    }
    req.setHeader('User-Agent', 'CloudClientForge');
    req.setHeader('Accept', '*/*');
    if (updateAbort) updateAbort.push(req);

    let settled = false;
    let connectTimer = null;
    let stallTimer = null;
    const clearTimers = () => {
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = null;
      }
      if (stallTimer) {
        clearInterval(stallTimer);
        stallTimer = null;
      }
    };
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimers();
      if (err) reject(err);
      else resolve(value);
    };
    const abortWith = (err) => {
      finish(err);
      try {
        req.abort();
      } catch (_) {}
    };

    // 连不上 / 长时间没有数据都要能自己退出，否则会一直卡在「下载中」
    connectTimer = setTimeout(() => abortWith(new Error('连接超时')), 30000);

    req.on('response', (res) => {
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = null;
      }
      const code = res.statusCode || 0;
      if (code !== 200) {
        try {
          res.resume();
        } catch (_) {}
        return finish(new Error('下载失败 HTTP ' + code));
      }
      const rawTotal = res.headers['content-length'];
      const total = Number(Array.isArray(rawTotal) ? rawTotal[0] : rawTotal || 0);
      let got = 0;
      let lastAt = Date.now();
      stallTimer = setInterval(() => {
        if (Date.now() - lastAt > 30000) abortWith(new Error('下载超时（长时间没有数据）'));
      }, 5000);
      const out = fs.createWriteStream(destFile);
      res.on('data', (buf) => {
        got += buf.length;
        lastAt = Date.now();
        if (onProgress) onProgress(got, total);
      });
      res.pipe(out);
      out.on('finish', () => out.close(() => finish(null, { bytes: got, total })));
      out.on('error', (err) => {
        try {
          out.destroy();
        } catch (_) {}
        finish(err);
      });
      res.on('error', (err) => {
        try {
          out.destroy();
        } catch (_) {}
        finish(err);
      });
      res.on('aborted', () => {
        try {
          out.destroy();
        } catch (_) {}
        finish(new Error('下载已取消'));
      });
    });

    req.on('error', (err) => finish(err));
    req.on('abort', () => finish(new Error('下载已取消')));
    // Electron 的 net.request 不像 node https.get 那样自动发出，必须显式 end()，
    // 否则请求永远不开始、也永远等不到 response。
    req.end();
  });
}

/** 优先走系统代理；代理不可用（只给浏览器配了代理）时退回直连。 */
async function downloadTo(url, destFile, onProgress) {
  try {
    return await netDownload(url, destFile, onProgress);
  } catch (err) {
    if (updateCanceled) throw err;
    console.warn('[update] 通过系统代理下载失败，改用直连重试：', err && err.message);
    try {
      fs.rmSync(destFile, { force: true });
    } catch (_) {}
    return await httpsDownload(url, destFile, onProgress);
  }
}

function httpsDownload(url, destFile, onProgress) {
  return new Promise((resolve, reject) => {
    const go = (u, depth) => {
      if (depth > 6) return reject(new Error('重定向次数过多'));
      let req;
      try {
        req = https.get(u, { headers: { 'User-Agent': 'CloudClientForge', Accept: '*/*' }, timeout: 30000 }, (res) => {
          const code = res.statusCode || 0;
          if (code >= 300 && code < 400 && res.headers.location) {
            res.resume();
            return go(new URL(res.headers.location, u).toString(), depth + 1);
          }
          if (code !== 200) {
            res.resume();
            return reject(new Error('下载失败 HTTP ' + code));
          }
          const total = Number(res.headers['content-length'] || 0);
          let got = 0;
          const out = fs.createWriteStream(destFile);
          res.on('data', (buf) => {
            got += buf.length;
            if (onProgress) onProgress(got, total);
          });
          res.pipe(out);
          out.on('finish', () => out.close(() => resolve({ bytes: got, total })));
          out.on('error', reject);
          res.on('error', reject);
        });
        req.on('timeout', () => { req.destroy(); reject(new Error('下载超时')); });
        req.on('error', reject);
        if (updateAbort) updateAbort.push(req);
      } catch (err) {
        reject(err);
      }
    };
    go(url, 0);
  });
}

function sha256File(file) {
  const h = require('node:crypto').createHash('sha256');
  const buf = fs.readFileSync(file);
  h.update(buf);
  return h.digest('hex').toUpperCase();
}

function runPowerShell(script) {
  return new Promise((resolve) => {
    const cp = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '' },
    });
    let out = '';
    cp.stdout.on('data', (b) => (out += b.toString('utf8')));
    cp.stderr.on('data', (b) => (out += b.toString('utf8')));
    cp.on('error', () => resolve(-1));
    cp.on('exit', (c) => resolve(c));
  });
}

ipcMain.handle('gui:update-run', async (e, info) => {
  const send = (stage, percent, extra) => {
    try {
      if (!e.sender.isDestroyed()) e.sender.send('gui:update-progress', { stage, percent, ...extra });
    } catch (_) {}
  };
  const zipUrl = info && info.zipUrl;
  const expectSha = info && info.sha256;
  const version = (info && info.latest) || 'new';
  if (!zipUrl) return { ok: false, error: '这个版本没有可下载的压缩包' };
  if (!forgeRoot) return { ok: false, error: '找不到程序目录' };

  updateAbort = [];
  updateCanceled = false;
  updateWorkDir = null;
  let zipFile = null;
  try {
    fs.mkdirSync(UPDATE_ROOT, { recursive: true });
    const dir = path.join(UPDATE_ROOT, version);
    updateWorkDir = dir;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    zipFile = path.join(dir, (info.zipName || 'update.zip'));

    send('download', 0);
    if (/^https?:/i.test(zipUrl)) {
      await downloadTo(zipUrl, zipFile, (got, total) => {
        const pct = total > 0 ? Math.min(70, Math.round((got / total) * 70)) : 5;
        send('download', pct, { got, total });
      });
    } else {
      // 本地 zip（自测用）：直接复制
      fs.copyFileSync(zipUrl.replace(/^file:\/\//i, ''), zipFile);
      send('download', 70, { got: 1, total: 1 });
    }
    if (updateCanceled) throw new Error('已取消更新');

    send('verify', 72);
    if (expectSha) {
      const actual = sha256File(zipFile);
      if (actual !== expectSha.toUpperCase()) {
        return { ok: false, error: 'SHA256 校验失败（下载不完整？）' };
      }
    }

    send('extract', 78);
    const outDir = path.join(dir, 'files');
    fs.rmSync(outDir, { recursive: true, force: true });
    const code = await runPowerShell(
      "Expand-Archive -LiteralPath '" + zipFile.replace(/'/g, "''") + "' -DestinationPath '" +
        outDir.replace(/'/g, "''") + "' -Force"
    );
    if (code !== 0) return { ok: false, error: '解压失败（exit ' + code + '）' };
    if (updateCanceled) throw new Error('已取消更新');

    // zip 里是一层 CloudClientForge\ 目录
    let srcRoot = path.join(outDir, 'CloudClientForge');
    if (!fs.existsSync(srcRoot)) {
      const subs = fs.readdirSync(outDir, { withFileTypes: true }).filter((d) => d.isDirectory());
      srcRoot = subs.length === 1 ? path.join(outDir, subs[0].name) : outDir;
    }

    send('apply', 88);
    const rc = await runPowerShell(
      "robocopy '" + srcRoot.replace(/'/g, "''") + "' '" + forgeRoot.replace(/'/g, "''") +
        "' /E /IS /IT /NFL /NDL /NJH /NJS /R:2 /W:1"
    );
    if (rc >= 8) return { ok: false, error: '覆盖文件失败（robocopy exit ' + rc + '）' };

    const exePath = path.join(forgeRoot, 'CloudClientForge.exe');
    const srcExe = path.join(srcRoot, 'CloudClientForge.exe');

    // exe 被占用（比如直接跑的就是它）时，交给一个延时脚本在退出后替换
    let exeOk = false;
    try {
      exeOk = fs.existsSync(srcExe) && fs.existsSync(exePath) &&
        fs.statSync(srcExe).size === fs.statSync(exePath).size;
    } catch (_) {}

    send('done', 100);

    if (!exeOk && fs.existsSync(srcExe)) {
      const cmd = path.join(process.env.TEMP || UPDATE_ROOT, 'ccf-update-' + version + '.cmd');
      const lines = [
        '@echo off',
        'timeout /t 2 /nobreak >nul',
        'copy /y "' + srcExe + '" "' + exePath + '" >nul 2>&1',
        'start "" "' + exePath + '"',
        'del "%~f0"',
      ];
      try {
        fs.writeFileSync(cmd, lines.join('\r\n'), 'ascii');
        spawn('cmd.exe', ['/c', cmd], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      } catch (_) {}
      setTimeout(() => { app.isQuitting = true; app.quit(); }, 300);
      return { ok: true, version, restartViaScript: true };
    }

    setTimeout(() => {
      try {
        if (fs.existsSync(exePath)) {
          const cp = spawn(exePath, [], { detached: true, stdio: 'ignore', cwd: forgeRoot });
          cp.unref();
        }
      } catch (_) {}
      app.isQuitting = true;
      app.quit();
    }, 600);

    return { ok: true, version };
  } catch (err) {
    if (updateCanceled) {
      try {
        if (updateWorkDir) fs.rmSync(updateWorkDir, { recursive: true, force: true });
      } catch (_) {}
      return { ok: false, canceled: true, error: '已取消更新' };
    }
    return { ok: false, error: (err && err.message) || String(err) };
  } finally {
    updateAbort = null;
    updateCanceled = false;
    updateWorkDir = null;
  }
});

ipcMain.handle('gui:update-cancel', () => {
  if (!updateAbort) return { ok: false, active: 0 };
  updateCanceled = true;
  return { ok: true, active: killActiveDownloads() };
});
ipcMain.handle('gui:check-update', async () => {
  const current = APP_VERSION;
  const url = 'https://api.github.com/repos/erhuobuer233/CloudClientForge/releases/latest';
  const data = await new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (!done) {
        done = true;
        resolve(v);
      }
    };
    try {
      const req = https.get(
        url,
        {
          headers: { 'User-Agent': 'CloudClientForge/' + current, Accept: 'application/vnd.github+json' },
          timeout: 8000,
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            return finish(null);
          }
          let buf = '';
          res.setEncoding('utf8');
          res.on('data', (c) => (buf += c));
          res.on('end', () => {
            try {
              finish(JSON.parse(buf));
            } catch (_) {
              finish(null);
            }
          });
        }
      );
      req.on('timeout', () => {
        req.destroy();
        finish(null);
      });
      req.on('error', () => finish(null));
    } catch (_) {
      finish(null);
    }
  });

  if (!data || !data.tag_name) return { ok: false, current, error: '连不上 GitHub' };
  const latest = String(data.tag_name).replace(/^v/i, '');
  const assets = Array.isArray(data.assets) ? data.assets : [];
  const zip = assets.find((a) => /win-x64\.zip$/i.test(a.name || '')) || null;
  const body = String(data.body || '');
  const shaMatch = body.match(/SHA256[^0-9A-F]*([0-9A-F]{64})/i);
  return {
    ok: true,
    current,
    latest,
    newer: cmpVersion(latest, current) > 0,
    url: data.html_url,
    zipUrl: zip ? zip.browser_download_url : null,
    zipName: zip ? zip.name : null,
    zipSize: zip ? zip.size : 0,
    sha256: shaMatch ? shaMatch[1].toUpperCase() : null,
  };
});

ipcMain.handle('gui:open-external', (_e, u) => {
  const url = String(u || '');
  if (!/^https:\/\//i.test(url)) return false;
  shell.openExternal(url).catch(() => {});
  return true;
});

ipcMain.handle('gui:install-toolchain', async () => {
  const script = path.join(forgeRoot || '', 'tools', 'install-toolchain.ps1');
  if (!forgeRoot || !fs.existsSync(script)) {
    return { ok: false, error: '找不到 tools/install-toolchain.ps1' };
  }
  const code = await new Promise((resolve) => {
    const cp = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], {
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '' },
    });
    const send = (channel, payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
    };
    send('gui:toolchain-stage', { stage: 'npm', percent: 8 });
    const pipe = (stream) => {
      stream.on('data', (buf) => {
        const text = buf.toString('utf8');
        send('gui:toolchain-log', text);
        if (/Electron 运行时(缺失|二进制)|补下载二进制/.test(text)) {
          send('gui:toolchain-stage', { stage: 'runtime', percent: 55 });
        }
        if (/\[OK\] 工具链就绪/.test(text)) {
          send('gui:toolchain-stage', { stage: 'done', percent: 100 });
        }
      });
    };
    pipe(cp.stdout);
    pipe(cp.stderr);
    cp.on('error', () => resolve(-1));
    cp.on('exit', (c) => resolve(c));
  });
  return { ok: code === 0, code, info: forgeInfo() };
});

ipcMain.handle('gui:show-main', () => {
  showMainWindow();
  return true;
});

// ---- 客户端：删除 / 重命名 / 换图标（只允许动 Cloudgame 目录内的东西）----

function clientsGuard(p) {
  const root = forgeRoot ? path.join(forgeRoot, 'Cloudgame') : null;
  if (!root) throw new Error('没找到生成器目录');
  const base = path.resolve(root) + path.sep;
  const target = path.resolve(String(p || ''));
  if (!target.toLowerCase().startsWith(base.toLowerCase()) || target === path.resolve(root)) {
    throw new Error('路径不在 Cloudgame 目录内，已拒绝');
  }
  return target;
}

// ---- 客户端更新：串行排队（同一时间只跑一个，后来的自动排队）----
const updateQueue = [];
let updateRunner = null;
let updateSeq = 0;

function updateProgressSender(win) {
  return (exePath, percent, stage, line) => {
    if (!win || win.isDestroyed()) return;
    try {
      win.webContents.send('gui:client-update-progress', { exePath, percent, stage, line });
    } catch (_) {}
    if (line && String(line).trim()) {
      try {
        win.webContents.send('gui:client-update-log', line);
      } catch (_) {}
    }
  };
}

async function runClientUpdate(job) {
  const { exePath, dir, url, forge, notify } = job;
  const forgeArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', forge, '-Url', url, '-Out', dir, '-Force'];
  let percent = 2;
  const lockFile = updateLockFile(dir);
  let lastLockWrite = 0;

  /**
   * 把 pid / 进度写进锁文件：关掉程序再打开时，新实例也能看到真实进度；
   * 进程不在了也能据此判断这次更新已经结束（见 collectUpdateLocks）。
   */
  const patchLock = (extra, force) => {
    const now = Date.now();
    if (!force && now - lastLockWrite < 1200) return;
    lastLockWrite = now;
    try {
      let meta = {};
      try {
        meta = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      } catch (_) {}
      fs.writeFileSync(lockFile, JSON.stringify({ ...meta, ...extra, updatedAt: now }), 'utf8');
    } catch (_) {}
  };

  notify(exePath, percent, 'start', '开始更新：' + path.basename(dir));
  const code = await new Promise((resolve) => {
    const cp = spawn('powershell.exe', forgeArgs, {
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '' },
    });
    patchLock({ pid: cp.pid, percent, startedAt: Date.now() }, true);
    const pipe = (stream) => {
      stream.on('data', (buf) => {
        const text = buf.toString('utf8');
        // forge.ps1 的阶段日志是 "== 3/6 打包" 这种格式
        const m = text.match(/==\s*(\d)\s*\/\s*6/) || text.match(/\[(\d)\s*\/\s*6\]/);
        if (m) {
          const step = Number(m[1]);
          percent = Math.max(percent, Math.min(96, Math.round(((step - 1) / 6) * 100) + 4));
          patchLock({ percent }, false);
        }
        notify(exePath, percent, 'running', text);
      });
    };
    pipe(cp.stdout);
    pipe(cp.stderr);
    cp.on('error', () => resolve(-1));
    cp.on('exit', (c) => resolve(c));
  });
  notify(exePath, 100, code === 0 ? 'done' : 'fail', code === 0 ? '更新完成' : '更新失败（exit ' + code + '）');
  return { ok: code === 0, code, url };
}

function pumpUpdateQueue() {
  if (updateRunner || !updateQueue.length) return;
  const job = updateQueue.shift();
  updateRunner = (async () => {
    try {
      const res = await runClientUpdate(job);
      job.resolve(res);
    } catch (err) {
      job.resolve({ ok: false, error: (err && err.message) || String(err) });
    } finally {
      updateRunner = null;
      updatingPaths.delete(job.exePath);
      try {
        fs.rmSync(updateLockFile(job.dir), { force: true });
      } catch (_) {}
      if (job.notify) job.notify(job.exePath, 100, 'finished', '');
      pumpUpdateQueue();
    }
  })();
}

ipcMain.handle('gui:client-update', async (e, exePath) => {
  if (!forgeRoot) return { ok: false, error: '没找到生成器目录' };

  let p = null;
  try {
    p = clientsGuard(exePath);
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
  const dir = path.dirname(p);
  if (updatingPaths.has(p)) return { ok: false, queued: true, error: '正在更新中' };
  // 磁盘上的更新锁：程序重启后也能知道它正在更新，避免重复排队
  const lockFile = updateLockFile(dir);
  try {
    if (Date.now() - fs.statSync(lockFile).mtimeMs < UPDATE_LOCK_TTL) {
      let meta = {};
      try {
        meta = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      } catch (_) {}
      if (isPidAlive(meta.pid)) return { ok: false, queued: true, error: '正在更新中' };
      // 进程已经没了：这是上次残留的锁，直接清掉继续
      fs.rmSync(lockFile, { force: true });
    }
  } catch (_) {}

  let url = null;
  try {
    const src = fs.readFileSync(path.join(dir, 'app', 'src', 'main.js'), 'utf8');
    const m = src.match(/const CLOUD_URL = '([^']+)'/);
    if (m) url = m[1];
  } catch (_) {}
  if (!url) return { ok: false, error: '读不到这个客户端的目标网址，无法自动更新（请重新手动生成）' };

  const forge = path.join(forgeRoot, 'forge.ps1');
  if (!fs.existsSync(forge)) return { ok: false, error: '找不到 forge.ps1' };

  // 同一个客户端已经在排队/在跑 -> 不重复加
  const existing = updateQueue.find((j) => j.exePath === p);
  if (existing) return { ok: false, queued: true, position: updateQueue.indexOf(existing) + 1, error: '已在更新队列中' };

  const win = BrowserWindow.fromWebContents(e.sender);
  const notify = updateProgressSender(win);
  const id = ++updateSeq;
  const position = updateQueue.length + (updateRunner ? 1 : 0) + 1;

  updateQueue.push({ id, exePath: p, dir, url, forge, notify, resolve: () => {} });
  updatingPaths.add(p);
  try {
    fs.writeFileSync(
      updateLockFile(dir),
      JSON.stringify({
        name: path.basename(p, path.extname(p)),
        host: path.basename(dir),
        exePath: p,
        url,
        startedAt: Date.now(),
        percent: 0,
      }),
      'utf8'
    );
  } catch (_) {}
  pumpUpdateQueue();
  return { ok: true, queued: true, position };
});
ipcMain.handle('gui:client-delete', (_e, exePath) => {
  try {
    const p = clientsGuard(exePath);
    const dir = path.dirname(p);
    fs.rmSync(dir, { recursive: true, force: true });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

ipcMain.handle('gui:client-rename', (_e, exePath, newName) => {
  try {
    const p = clientsGuard(exePath);
    const dir = path.dirname(p);
    const oldBase = path.basename(p, path.extname(p));
    const clean = String(newName || '')
      .replace(/[\\/:*?"<>|]/g, '')
      .trim()
      .slice(0, 60);
    if (!clean) return { ok: false, error: '名字不能为空' };
    if (clean === oldBase) return { ok: false, error: '名字没变化' };
    const target = path.join(dir, clean + '.exe');
    if (fs.existsSync(target)) return { ok: false, error: '同名文件已存在' };
    fs.renameSync(p, target);

    // 同目录的 Start *.cmd 里引用了 exe 名，一起改
    let cmds = [];
    try {
      cmds = fs.readdirSync(dir).filter((n) => /^Start .+\.cmd$/i.test(n));
    } catch (_) {}
    for (const f of cmds) {
      const fp = path.join(dir, f);
      try {
        const txt = fs.readFileSync(fp, 'utf8');
        if (txt.includes(oldBase)) {
          fs.writeFileSync(fp, txt.split(oldBase).join(clean), 'utf8');
        }
        const next = 'Start ' + clean + '.cmd';
        if (f !== next) fs.renameSync(fp, path.join(dir, next));
      } catch (_) {}
    }
    return { ok: true, exePath: target, name: clean };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

ipcMain.handle('gui:client-set-icon', async (_e, exePath) => {
  try {
    const p = clientsGuard(exePath);
    const dir = path.dirname(p);
    const assets = path.join(dir, 'app', 'assets');
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择图标（建议 256×256 的 PNG）',
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['png', 'ico', 'jpg', 'jpeg', 'bmp'] }],
    });
    if (res.canceled || !res.filePaths || !res.filePaths[0]) return { ok: false, canceled: true };
    const script = path.join(forgeRoot, 'lib', 'make-icon.ps1');
    if (!fs.existsSync(script)) return { ok: false, error: '缺少 lib/make-icon.ps1' };
    if (!fs.existsSync(assets)) return { ok: false, error: '这个客户端没有 app/assets 目录' };

    const code = await new Promise((resolve) => {
      const pargs = [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        script,
        '-Source',
        res.filePaths[0],
        '-OutDir',
        assets,
      ];
      const cp = spawn('powershell.exe', pargs, { windowsHide: true, stdio: 'ignore' });
      cp.on('error', () => resolve(-1));
      cp.on('exit', (c) => resolve(c));
    });
    if (code !== 0) return { ok: false, error: '图标转换失败（exit ' + code + '）' };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

ipcMain.handle('gui:launch-client', async (_e, exePath) => {
  const p = String(exePath || '');
  if (!p) return { ok: false, error: '缺少路径' };
  if (!fs.existsSync(p)) return { ok: false, error: '文件不存在：' + p };
  try {
    const err = await shell.openPath(p);
    return err ? { ok: false, error: err } : { ok: true };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

ipcMain.handle('gui:reveal', (_e, target) => {
  try {
    shell.showItemInFolder(String(target || ''));
    return true;
  } catch (_) {
    return false;
  }
});

ipcMain.handle('gui:open-path', async (_e, p) => {
  if (!p) return false;
  try {
    const err = await shell.openPath(p);
    return !err;
  } catch (_) {
    return false;
  }
});

ipcMain.handle('gui:copy', (_e, text) => {
  const { clipboard } = require('electron');
  clipboard.writeText(String(text || ''));
  return true;
});

ipcMain.on('gui:minimize', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (win && !win.isDestroyed()) win.minimize();
});
ipcMain.on('gui:close', (e) => {
  killChild();
  const win = BrowserWindow.fromWebContents(e.sender);
  if (win && !win.isDestroyed()) {
    if (tray) win.hide();
    else app.quit();
  } else {
    app.quit();
  }
});

// ---------------------------------------------------------------- 自动领取（隐藏窗口，复用客户端登录态）

const APP_DATA_DIR = process.env.APPDATA || path.join(require('node:os').homedir(), 'AppData', 'Roaming');
const claimSessions = new Map();

/** 从生成的客户端目录读出：产品名（决定 %APPDATA% 目录）、入口网址 */
function readClientMeta(dir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'app', 'package.json'), 'utf8'));
  const product = pkg.productName || pkg.name || '';
  let url = null;
  try {
    const src = fs.readFileSync(path.join(dir, 'app', 'src', 'main.js'), 'utf8');
    const m = src.match(/const CLOUD_URL = '([^']+)'/);
    if (m) url = m[1];
  } catch (_) {}
  return {
    product,
    url,
    userDataPath: product ? path.join(APP_DATA_DIR, product) : null,
  };
}

/** 和客户端共用同一个浏览器配置目录 -> 已登录状态可以直接复用 */
function sessionForProfile(dir) {
  if (claimSessions.has(dir)) return claimSessions.get(dir);
  const ses = session.fromPath(dir, { cache: false });
  claimSessions.set(dir, ses);
  return ses;
}

/**
 * 打开一次页面（隐藏窗口）让站点自己完成领取，然后立刻销毁。
 * 领取是站点在加载后自动做的，所以这里只需停留一小会儿。
 */
function runClaim(meta, dwellMs) {
  return new Promise((resolve, reject) => {
    let ses;
    try {
      ses = sessionForProfile(meta.userDataPath);
    } catch (err) {
      reject(new Error('无法复用登录状态：' + ((err && err.message) || err)));
      return;
    }
    let win;
    try {
      win = new BrowserWindow({
        show: false,
        width: 1100,
        height: 760,
        webPreferences: {
          session: ses,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false,
          paintWhenInitiallyHidden: true,
        },
      });
    } catch (err) {
      reject(new Error('创建窗口失败（该客户端可能正在运行）：' + ((err && err.message) || err)));
      return;
    }

    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      try {
        if (win && !win.isDestroyed()) win.destroy();
      } catch (_) {}
      if (err) reject(err);
      else resolve(true);
    };

    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('did-fail-load', (_e, code, desc) => {
      // -3 = 被主动取消，忽略；其它错误照样等一会再关，避免站点自动重定向时误判
      if (code === -3) return;
    });

    const timer = setTimeout(() => finish(new Error('等待超时')), dwellMs + 20000);
    win
      .loadURL(meta.url)
      .catch(() => {})
      .finally(() => {
        setTimeout(() => {
          clearTimeout(timer);
          finish(null);
        }, dwellMs);
      });
  });
}

ipcMain.handle('gui:claim-run', async (e, exePaths) => {
  const list = Array.isArray(exePaths) ? exePaths : [];
  const results = [];
  for (let i = 0; i < list.length; i++) {
    let dir;
    try {
      dir = path.dirname(clientsGuard(list[i]));
    } catch (err) {
      results.push({ ok: false, name: '', error: (err && err.message) || String(err) });
      continue;
    }
    let meta;
    try {
      meta = readClientMeta(dir);
    } catch (err) {
      results.push({ ok: false, name: path.basename(dir), error: '读不到客户端信息' });
      continue;
    }
    const label = meta.product || path.basename(dir);
    if (!meta.url) {
      results.push({ ok: false, name: label, error: '读不到入口网址' });
      continue;
    }
    const send = (stage, extra) => {
      try {
        if (!e.sender.isDestroyed()) e.sender.send('gui:claim-progress', { index: i, total: list.length, name: label, stage, ...extra });
      } catch (_) {}
    };
    send('open');
    try {
      await runClaim(meta, 9000);
      results.push({ ok: true, name: label });
      send('done');
    } catch (err) {
      results.push({ ok: false, name: label, error: (err && err.message) || String(err) });
      send('fail', { error: (err && err.message) || String(err) });
    }
  }
  return { ok: results.every((r) => r.ok), results };
});

// ---------------------------------------------------------------- 时长（免费 / 付费 / 畅玩卡）

const DURATION_TTL = 2 * 60 * 1000;   // 普通刷新的缓存时间；点「刷新」会强制重新读
const DURATION_TIMEOUT = 15000;       // 单个客户端最多等多久
const durationCache = new Map();      // exePath -> { ts, result }
const durationReads = new Map();      // exePath -> Promise（避免重复开窗口）

function chromeUserAgent() {
  const ver = process.versions.chrome || '140.0.0.0';
  return (
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    `(KHTML, like Gecko) Chrome/${ver} Safari/537.36`
  );
}

/** 客户端用的 partition 名字（登录状态在 %APPDATA%\\<产品>\\Partitions\\<slug>） */
function readClientPartition(dir) {
  try {
    const src = fs.readFileSync(path.join(dir, 'app', 'src', 'main.js'), 'utf8');
    const m = src.match(/const PARTITION = 'persist:([^']+)'/);
    if (m) return m[1];
  } catch (_) {}
  return null;
}

/**
 * 从页面捕获到的 JSON 里找时长。目前覆盖两种云游戏平台的返回结构：
 *   · 鹰角系：wallet_info -> free_time_info / pay_time_info / play_card_info（秒 / 过期时间戳）
 *   · manjuu 系：user/online 内的 userAssetDetail（分钟 / 畅玩卡剩余毫秒）
 */
function findDurationInHits(hits) {
  const list = Array.isArray(hits) ? hits : [];
  for (const h of list) {
    let json = null;
    try {
      json = JSON.parse(h.body);
    } catch (_) {
      continue;
    }
    const data = json && json.data;
    if (!data || typeof data !== 'object') continue;

    if (data.free_time_info || data.pay_time_info || data.play_card_info) {
      const seconds = (o) => Number(o && o.left_time_seconds) || 0;
      const expire = Number(data.play_card_info && data.play_card_info.expire_time_seconds) || 0;
      return {
        freeMinutes: Math.floor(seconds(data.free_time_info) / 60),
        paidMinutes: Math.floor(seconds(data.pay_time_info) / 60),
        card: { active: expire * 1000 > Date.now(), expireAt: expire ? expire * 1000 : 0 },
      };
    }

    const asset = data.userAssetDetail;
    if (asset && (typeof asset.freeMinutesBalance === 'number' || typeof asset.paidMinutesBalance === 'number')) {
      return {
        freeMinutes: Number(asset.freeMinutesBalance) || 0,
        paidMinutes: Number(asset.paidMinutesBalance) || 0,
        card: { active: !!asset.unlimitedCardEffective, remainingMs: Number(asset.unlimitedCardRemainingMillis) || 0 },
      };
    }
  }
  return null;
}

/** 读出某个客户端的时长（短暂打开一个隐藏窗口，复用该客户端的登录状态） */
async function readClientDurations(exePath, force) {
  const cached = durationCache.get(exePath);
  if (!force && cached && Date.now() - cached.ts < DURATION_TTL) return cached.result;
  if (durationReads.has(exePath)) return durationReads.get(exePath);

  const job = (async () => {
    const dir = path.dirname(exePath);
    let meta;
    try {
      meta = readClientMeta(dir);
    } catch (_) {
      return { error: '读不到客户端信息' };
    }
    if (!meta.url) return { error: '读不到入口网址' };

    const slug = readClientPartition(dir);
    const profile = slug && meta.userDataPath
      ? path.join(meta.userDataPath, 'Partitions', slug)
      : meta.userDataPath;

    let ses;
    try {
      ses = session.fromPath(profile, { cache: false });
    } catch (_) {
      return { error: '无法读取登录状态（客户端可能正在运行）' };
    }

    let win = null;
    const result = await new Promise((resolve) => {
      let settled = false;
      const done = (r) => {
        if (settled) return;
        settled = true;
        resolve(r);
      };
      const timer = setTimeout(() => done({ error: '读取超时（可能未登录）' }), DURATION_TIMEOUT);

      try {
        win = new BrowserWindow({
          show: false,
          width: 1280,
          height: 800,
          webPreferences: {
            session: ses,
            // 这个窗口只加载官方页面、不暴露 Node；关闭隔离是为了让 preload
            // 能记录页面自己的 fetch/XHR 返回（签名由页面自己算，我们不碰）。
            sandbox: false,
            contextIsolation: false,
            nodeIntegration: false,
            backgroundThrottling: false,
            spellcheck: false,
            preload: path.join(__dirname, 'duration-preload.js'),
          },
        });
        win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        win.webContents.setUserAgent(chromeUserAgent());

        const poll = async () => {
          if (settled) return;
          try {
            const hits = await win.webContents.executeJavaScript('window.__ccfHits || []', true);
            const found = findDurationInHits(hits);
            if (found) {
              clearTimeout(timer);
              return done(found);
            }
          } catch (_) {}
          if (!settled) setTimeout(poll, 600);
        };

        win.loadURL(meta.url).catch(() => {});
        setTimeout(poll, 900);
      } catch (err) {
        clearTimeout(timer);
        done({ error: '读取失败：' + ((err && err.message) || err) });
      }
    });

    try {
      if (win && !win.isDestroyed()) win.destroy();
    } catch (_) {}

    return result;
  })();

  durationReads.set(exePath, job);
  try {
    const result = await job;
    durationCache.set(exePath, { ts: Date.now(), result });
    return result;
  } finally {
    durationReads.delete(exePath);
  }
}

ipcMain.handle('gui:client-durations', async (_e, exePaths, opts) => {
  const force = !!(opts && opts.force);
  const list = Array.isArray(exePaths) ? exePaths : [];
  const out = [];
  for (const p of list) {
    let safe = null;
    try {
      safe = clientsGuard(p);
    } catch (_) {
      out.push({ exePath: p, error: '路径无效' });
      continue;
    }
    try {
      out.push({ exePath: p, ...(await readClientDurations(safe, force)) });
    } catch (err) {
      out.push({ exePath: p, error: (err && err.message) || '读取失败' });
    }
  }
  return out;
});

// ---------------------------------------------------------------- 运行缓存（单文件 exe 自解压目录）

function dirSizeSync(root) {
  let total = 0;
  const stack = [root];
  while (stack.length) {
    const cur = stack.pop();
    let ents;
    try {
      ents = fs.readdirSync(cur, { withFileTypes: true });
    } catch (_) {
      continue;
    }
    for (const ent of ents) {
      const fp = path.join(cur, ent.name);
      if (ent.isDirectory()) stack.push(fp);
      else {
        try {
          total += fs.statSync(fp).size;
        } catch (_) {}
      }
    }
  }
  return total;
}

ipcMain.handle('gui:list-caches', () => {
  const base = process.env.LOCALAPPDATA || '';
  if (!base) return { ok: false, items: [], error: '找不到 LOCALAPPDATA' };
  let ents = [];
  try {
    ents = fs.readdirSync(base, { withFileTypes: true });
  } catch (err) {
    return { ok: false, items: [], error: (err && err.message) || String(err) };
  }
  const items = [];
  for (const ent of ents) {
    if (!ent.isDirectory() || !/Desktop$/i.test(ent.name)) continue;
    const dir = path.join(base, ent.name);
    // 只认我们自己生成的缓存：必须带 runtime 子目录，避免误列/误删别的软件目录
    if (!fs.existsSync(path.join(dir, 'runtime'))) continue;
    items.push({ name: ent.name, path: dir, size: dirSizeSync(dir) });
  }
  items.sort((a, b) => b.size - a.size);
  return { ok: true, items };
});

ipcMain.handle('gui:delete-caches', (_e, targets) => {
  const base = (process.env.LOCALAPPDATA || '').toLowerCase();
  const results = [];
  for (const p of Array.isArray(targets) ? targets : []) {
    const abs = path.resolve(String(p || ''));
    const okPath = base && abs.toLowerCase().startsWith(base) && /Desktop$/i.test(path.basename(abs));
    if (!okPath) {
      results.push({ path: abs, ok: false, error: '路径不安全，已跳过' });
      continue;
    }
    let firstErr = null;
    try {
      fs.rmSync(abs, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 });
    } catch (err) {
      firstErr = err;
      // 有些文件被占用/只读时 Node 删不掉，退回系统 rmdir 再试一次
      try {
        execFileSync('cmd.exe', ['/c', 'rmdir', '/s', '/q', abs], { windowsHide: true, timeout: 30000 });
      } catch (_) {}
    }
    if (!fs.existsSync(abs)) {
      results.push({ path: abs, ok: true });
    } else {
      const own = abs.toLowerCase() === path.join(process.env.LOCALAPPDATA || '', 'CloudClientForgeDesktop').toLowerCase();
      results.push({
        path: abs,
        ok: false,
        error: own
          ? '这是本程序自己的运行缓存，正在使用中；退出 CloudClientForge 后再删，或直接忽略（下次启动会复用）'
          : ((firstErr && firstErr.code === 'EPERM' || firstErr && firstErr.code === 'EBUSY')
              ? '文件被占用或被安全软件拦截（受控文件夹访问 / 杀软），可尝试以管理员身份运行后再删'
              : (firstErr && firstErr.message) || '未知错误'),
      });
    }
  }
  return { ok: results.every((r) => r.ok), results };
});
// ---------------------------------------------------------------- 启动

// 自测钩子：设置 CCF_DURATION_SELFTEST=<输出文件> 时，启动后读取所有客户端时长并退出
// （正常使用不会设置这个环境变量）
const DURATION_SELFTEST = process.env.CCF_DURATION_SELFTEST || '';

if (!singleInstance) {
  // 已经有一个 CloudClientForge 在跑，本进程直接退出
} else if (DURATION_SELFTEST) {
  app.whenReady().then(async () => {
    forgeRoot = findForgeRoot();
    const out = [];
    for (const it of listClients()) {
      try {
        out.push({ host: it.host, ...(await readClientDurations(it.exePath, true)) });
      } catch (err) {
        out.push({ host: it.host, error: (err && err.message) || String(err) });
      }
    }
    try {
      fs.writeFileSync(DURATION_SELFTEST, JSON.stringify(out, null, 2), 'utf8');
    } catch (_) {}
    app.exit(0);
  });
} else app.whenReady().then(() => {
  forgeRoot = findForgeRoot();
  createTray();
  createLauncherWindow(); // 启动器就是主窗口
  app.on('activate', () => showLauncherWindow());
});

app.on('window-all-closed', () => {
  if (DURATION_SELFTEST) return; // 自测时窗口会全部关掉，但进程要继续跑完
  if (!tray) app.quit();
});
app.on('before-quit', () => {
  app.isQuitting = true;
  killChild();
});

// 便于自动化测试（正常运行时不会设置这个环境变量）
if (process.env.CCF_EXPORT_INTERNALS) {
  module.exports = { findDurationInHits, readClientDurations };
}