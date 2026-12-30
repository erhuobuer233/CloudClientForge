# CloudClientForge

[![Release](https://img.shields.io/github/v/release/erhuobuer233/CloudClientForge?label=release)](https://github.com/erhuobuer233/CloudClientForge/releases/latest)
[![License](https://img.shields.io/github/license/erhuobuer233/CloudClientForge)](LICENSE)
![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0078D6)

**把任何云游戏网页变成一个 Windows 桌面客户端**：输入网址 → 输出单文件 exe，双击就玩。

> 非官方工具：只是把你自己能打开的网页装进本地窗口，不绕过登录、不修改游戏文件、
> 不包含任何厂商资源；请遵守各站点服务条款，仅个人使用。

## 功能亮点

- **一键生成客户端**：单文件 exe，自带窗口化启动、进游戏自动全屏、退出游戏恢复窗口
- **登录持久化**：独立浏览器配置，下次打开免登录；外链（公告 / 下载 / 用户中心 / 协议）交给系统浏览器
- **启动器**：列出已生成的客户端，一键启动、重命名、更换图标、删除；自动检测旧版本并一键更新
- **账号时长**：每个客户端显示**免费时长 / 付费时长 / 畅玩卡状态**，点「刷新」重新读取；
  支持鹰角、manjuu、完美 / 异环，其他云游戏自动识别 + 可配置适配（见 [docs/duration-adapters.md](docs/duration-adapters.md)）
- **自更新**：下载跟随系统代理 / PAC，可随时取消，校验 SHA256；更新完成后自动清理临时文件
- **皮肤与设置**：深色 / 浅色主题；标题栏 ⚙ 设置里可改关闭行为（每次询问 / 最小化到托盘 / 直接退出）、
  检查更新、清理运行缓存
- **启动时静默检查更新**：只有发现新版本才在底部显示「发现新版本 + 立即更新」
- **离线打包**：生成客户端直接复用本地 Electron 运行时（1.4.7 起不再依赖 electron-builder 的网络下载）

> 小提示：读取时长时会打开客户端页面，这个过程本身就会登录并领取每日免费时长，所以不再单独提供「一键签到」。

## 下载

到 [Releases](https://github.com/erhuobuer233/CloudClientForge/releases/latest) 下载
`CloudClientForge-v<版本>-win-x64.zip`，解压到任意目录（**路径尽量短、避免中文**），双击 `CloudClientForge.exe`。

- 首次启动会解包运行环境（约 4 秒），之后约 1 秒
- 第一次生成客户端前会检查工具链：缺 Electron 时自动下载（需要联网，Electron 44 起需单独下载运行时）
- 运行环境：**Windows 10 / 11（x64）**、PowerShell 5.1+、.NET Framework 4.x（系统自带）
- 只有**首次安装工具链**需要 Node.js 22.12+ 与 npm；已经装好工具链后，生成客户端可离线进行

## 快速开始

### 图形界面

1. 双击 **`CloudClientForge.exe`**，打开**启动器**
2. 点标题栏 **+**（或托盘菜单「生成客户端」）打开生成窗口
3. 粘贴云游戏网址（例如 `https://example.com/cloudgame`）→ 点 **「生成客户端」**
4. 等 6 个阶段走完，产物在 `Cloudgame\<网址域名>\`；回启动器就能看到卡片

启动器卡片上的按钮：

| 按钮 | 作用 |
| --- | --- |
| 启动 | 直接运行生成的客户端（也可以双击卡片） |
| 文件夹 | 打开客户端所在目录 |
| 更新 | 用当前版本的生成器重新生成（保留原网址、输出目录和登录配置） |
| ⋯ | 重命名 / 更换图标 / 删除客户端 |
| 刷新 | 重新扫描列表并重读账号时长 |

标题栏 **⚙ 设置**：关闭启动器时的行为（每次询问 / 最小化到托盘 / 直接退出）、检查更新、清理运行缓存。
关闭询问弹窗里的「记住我的选择」会保存你的选择。

### 命令行

```powershell
# 最简：只给网址（产品名 / 图标 / 显示名自动推导）
powershell -ExecutionPolicy Bypass -File forge.ps1 -Url "https://example.com/cloudgame"

# 指定名字
powershell -ExecutionPolicy Bypass -File forge.ps1 `
    -Url "https://example.com/cloudgame" `
    -Name "Example Cloud" `
    -DisplayName "示例云游戏"

# 同时创建桌面 / 开始菜单快捷方式
powershell -ExecutionPolicy Bypass -File forge.ps1 -Url "..." -Shortcuts
```

也可以双击 `forge.cmd`（会提示输入网址）。忘了参数时直接运行 `forge.ps1` / `forge.ps1 -Help`。

## 生成出来的东西

```
<输出目录>\Cloudgame\example.com\
├─ Example Cloud.exe           ← 单文件客户端（双击即用）
├─ Example Cloud.zip           ← 分发包（exe + 说明，可直接发给别人）
├─ app\                        ← Electron 源码（改逻辑后可用 tools\build-client.ps1 重打包）
├─ _build\launcher.cs
├─ tools\build-client.ps1      ← 重新打包（一条命令）
├─ README.md / CHANGELOG.md
└─ dist\
```

默认输出到 `<本目录>\Cloudgame\<网址域名>`，一个站点一个文件夹，不会互相覆盖。
传了 `-Out`（或在界面里填了目录）就用你指定的；如果把目录指到生成器自己身上，生成器会拒绝并提示。

### 客户端自带功能

- 默认 **1280×800 窗口化**，开始游戏自动全屏，退出游戏恢复原窗口
- 圆角启动画面 + 圆角自绘对话框（退出确认 / 加载失败 / 页面卡住）
- 登录状态持久化、全屏防息屏、后台不降频
- 网页类入口（公告 / 下载 / 用户中心 / 协议）交给系统浏览器，客户端停在游戏页
- 关窗确认 + 强制退出，不留后台残留
- 托盘菜单：全屏 / 启动时自动全屏 / 玩游戏时自动全屏 / 防息屏 / 退出前询问 / 重新加载 / 回到入口
- 单文件 exe（带缓存自解压启动器）：首次解包约 4 秒，之后约 1 秒

快捷键：`F11` / `Alt+Enter` 全屏切换；`Ctrl+Shift+H` 回入口；`F12` / `Ctrl+Shift+I` 开发者工具；
`Ctrl +` / `Ctrl -` / `Ctrl+0` 缩放；`Ctrl+W` 已屏蔽。`F5` / `Ctrl+R` 故意不拦截（会和游戏内按键冲突）。

## 参数

| 参数 | 说明 |
| --- | --- |
| `-Url`（必填） | 云游戏网页地址 |
| `-Name` | 英文产品名（exe / 目录名），默认由域名推导 |
| `-DisplayName` | 窗口标题 / 界面显示名，默认取网页标题 |
| `-Out` | 输出目录，默认 `<本目录>\Cloudgame\<网址域名>` |
| `-ProbeSelectors` | 「进入游戏」要看的画面元素 id，逗号分隔。默认 `WelinkGameVideo,gamePlayLayer,gameVideo,game-player,gameCanvas` |
| `-AllowUrls` | 额外允许留在客户端内的地址前缀（登录域名、支付域名等） |
| `-InAppUrls` | 白名单：额外允许在客户端内跳转的域名 / 网址前缀，逗号分隔（如 `cloud.ds.163.com,pay.example.com`） |
| `-IconUrl` | 指定图标地址；默认自动找页面 `<link rel="icon">`，再退回 `/favicon.ico` |
| `-SkipBuild` | 只生成工程，不打包 |
| `-SkipZip` | 不生成 zip |
| `-Shortcuts` | 生成桌面 / 开始菜单快捷方式 |
| `-Force` | 输出目录已存在时覆盖（先写到临时目录，成功后再整体替换） |
| `-OpenFolder` | 完成后打开输出目录 |

## 工作原理

1. **读网址**：抓页面（按页面 charset 解码），取标题和 favicon
2. **推导命名**：域名 → 英文产品名；网页标题 → 显示名；算出用户数据目录、缓存目录、单实例互斥名
3. **生成工程**：从 `lib\template\` 套模板写出 `app\src\main.js`、`preload.js`、`package.json`、`_build\launcher.cs`、`tools\*.ps1` 等
4. **生成图标**：favicon → 多分辨率 `icon.ico` + `icon.png`；没有 favicon 就用首字母占位图
5. **打包**：把 Electron 运行时复制成文件夹版，写入 `resources\app.asar`（直接复制 + asar，**不需要 electron-builder**）→ 压成 `payload.zip` → 按 SHA256 生成缓存指纹 → 用 .NET 自带 `csc` 把 payload 编进启动器 → 单文件 exe
6. **分发**：exe + 说明打成 zip；清理中间产物

### 客户端里的关键设计

- **开始游戏才全屏**：每 800ms 探测「是否在游戏画面」：① 页面自己全屏；② 命中画面元素可见且铺开；
  ③ 兜底：铺满 ≥70% 视口且正在播放的 video / canvas。只在状态跳变时动作，退出游戏恢复原窗口
- **UI 关闭后自动恢复视角**：站点 UI 打开会释放指针锁定，关闭后 Chromium 需要用户手势才能重新锁定。
  页面锁定被拒或光标被隐藏（`cursor: none`）时，主进程通过 `__ccfRelock()` 自动补锁，约 40ms 内恢复；
  托盘可关闭该功能
- **外链交给浏览器**：`window.open` / `target=_blank` / 顶层跳转，只要不是入口页同站点家族，全部交给系统浏览器
- **单文件缓存启动器**：首次解包到 `%LOCALAPPDATA%\<产品名>Desktop\runtime\<payload指纹>`，之后直接启动；
  重新打包后指纹变化，旧缓存自动清理

### 时长读取与适配

读取时把客户端已登录的浏览器配置**复制一份到临时目录**，用副本打开官网，记录页面自己发出的 JSON，
再解析时长；**不会改动客户端自己的登录状态**。客户端正在运行时跳过读取，先关掉再点刷新即可。

- 内置适配：鹰角系（`wallet_info`）、manjuu 系（`userAssetDetail`）、完美 / 异环（`remained*Duration`）
- 通用识别：同一层同时存在 free / paid 时间字段；或只有「剩余总时长」时显示「剩余 X」
- 识别不准时可在 `%APPDATA%\CloudClientForge\duration-adapters.json` 里按域名配置字段，格式见 [docs/duration-adapters.md](docs/duration-adapters.md)
- 读取失败会在 `%APPDATA%\CloudClientForge\duration-shapes\<域名>.json` 留下接口字段结构（只有字段名，没有数值）

## 常见问题

**站点打不开 / 超时？**
生成器需要先访问页面读标题和图标。站点需要登录、挂了或用代理时可能失败；先确认浏览器能打开。

**进游戏没有自动全屏？**
站点画面元素 id 不在默认列表里，且没被兜底命中。`F12` 找到游戏画面元素 id 后重新生成：
`forge.ps1 -Url "..." -ProbeSelectors "#你的id"`；或在客户端托盘里勾「启动时自动全屏」。

**图标是占位图？**
favicon 不是 PNG/JPG/ICO（如 webp/svg）时无法解码；用 `-IconUrl` 指定 png/ico，或替换 `app\assets\icon.ico` 后重新打包。

**提示需要安装 Node.js / 工具链？**
首次生成需要 Node.js 22.12+ 与 npm；界面会引导安装并自动装工具链（`npm install` + 下载 Electron 运行时）。
装完如果仍提示，关掉程序重新打开让 PATH 生效。

**生成客户端时报 electron-builder 失败？**
1.4.7 起生成客户端已经**不再使用 electron-builder**，直接复用本地 Electron 运行时；升级到 1.4.7 后重新生成即可。
（`tools\build-gui.ps1` 构建界面本身仍使用 electron-builder，只影响开发/发版。）

**提示找不到 Electron 运行时？**
Electron 44 起 `npm install` 不会自动下载运行时二进制，需执行一次
`node node_modules\electron\install.js`；生成脚本会自动检测并补下载（默认使用 npmmirror 镜像）。

**旧版本客户端自动全屏 / 外链行为异常？**
用当前版本重新生成或点「更新」即可；想保留原配置可以沿用同一个 `-Name`（用户数据在 `%APPDATA%\<产品名>`）。

## 数据与缓存位置

| 内容 | 位置 |
| --- | --- |
| 工具设置（主题 / 关闭行为等） | `%APPDATA%\CloudClientForge\settings.json` |
| 时长适配配置 | `%APPDATA%\CloudClientForge\duration-adapters.json`（可选） |
| 生成的客户端数据 / 登录状态 | `%APPDATA%\<产品名>\` |
| 客户端解包缓存 | `%LOCALAPPDATA%\<产品名>Desktop\runtime\<payload指纹>`（约 300MB） |
| 启动器解包缓存 | `%LOCALAPPDATA%\CloudClientForgeDesktop\runtime\` |
| 自更新临时文件 | `%APPDATA%\CloudClientForge\update\`（更新完自动清理） |

清理运行缓存：标题栏 ⚙ 设置 → 「清理运行缓存」。

## 开发

```
.
├─ CloudClientForge.exe    打包好的单文件启动器（界面）
├─ forge.ps1 / forge.cmd   生成客户端的主脚本（CLI）
├─ lib\template\           客户端模板（main.js / preload.js / launcher.cs / 启动画面 / 自绘对话框 / 打包脚本）
├─ lib\ensure-toolchain.ps1 工具链自检 / 自动安装
├─ gui\app\                界面源码（src/main.js、preload.js、ui/*）
├─ tools\                  build-gui.ps1（界面）/ make-release.ps1（便携包）/ smoke-test.ps1（冒烟测试）
├─ toolchain\              Electron 44.7.2 + electron-builder（node_modules 不进仓库）
├─ docs\                   时长适配说明、Release 说明模板
└─ .github\workflows\      CI 冒烟测试 / Release 自动发版
```

- 构建界面：`tools\build-gui.ps1`（首次完整约 1~2 分钟；改界面可用 `-Fast` 约 20 秒）
- 冒烟测试：`powershell -ExecutionPolicy Bypass -File tools\smoke-test.ps1`
- 打便携包：`powershell -ExecutionPolicy Bypass -File tools\make-release.ps1 -Version <版本>`
- 仓库不提交 `toolchain\node_modules`、`Cloudgame\`、`*.exe`、`*.zip`、`_build` 等产物；
  首次 clone 后进入 `toolchain\` 执行 `npm install` 和 `node node_modules\electron\install.js`
- 推 `v*` tag 会自动触发 Release 工作流：构建便携 zip、写 SHA256、创建 GitHub Release

## 合规与免责声明

- **不提供任何游戏资源**：仓库里没有游戏客户端、美术素材、字体、图标、账号数据；生成时的图标来自目标站点
- **不绕过任何技术措施**：不做登录绕过、反作弊规避、协议逆向、抓包改包；登录走站点自己的页面
- **遵守站点服务条款**：是否允许第三方外壳访问由各站点 ToS 决定；风险自负
- **生成的客户端只供个人本机使用**：包含站点图标与页面内容，版权归原权利人，**不要公开分发**
- 商标与名称归各自权利人所有；本项目与各站点无关联；示例一律使用 `example.com` 占位域名

## License

[MIT](LICENSE)
