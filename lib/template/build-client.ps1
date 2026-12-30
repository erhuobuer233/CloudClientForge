# 把文件夹版打包成「带缓存的单文件启动器」，输出到根目录 @@PRODUCT@@.exe
#
# 由 CloudClientForge 生成。用法（一条命令，缺文件夹版会自动生成）：
#   powershell -ExecutionPolicy Bypass -File tools\build-client.ps1
#
# 说明：运行环境（Electron 运行时 + asar 工具）来自生成器的 toolchain：
#   @@TOOLCHAIN@@\node_modules
# 文件夹版是直接复制 Electron 运行时 + 放好 app 得到的，不需要 electron-builder，离线也能打包。

$ErrorActionPreference = 'Stop'

$root      = '@@ROOT@@'
$appDir    = Join-Path $root 'release\win-unpacked'
$app       = Join-Path $root 'app'
$build     = Join-Path $root '_build'
$payload   = Join-Path $build 'payload.zip'
$infoCs    = Join-Path $build 'PayloadInfo.cs'
$out       = Join-Path $root '@@PRODUCT@@.exe'
$csc       = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$toolchain = '@@TOOLCHAIN@@'

if (-not (Test-Path $csc)) { throw "找不到 csc.exe：$csc" }

# Electron 44 起没有 postinstall：npm install 不会下载运行时二进制，这里先确认一次
$tcElectron = Join-Path $toolchain 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $tcElectron)) {
    throw "Electron 运行时缺失：$tcElectron`n请在 `"$toolchain`" 目录执行：npm install 之后 node node_modules\electron\install.js"
}
if (-not (Test-Path (Join-Path $build 'launcher.cs'))) { throw "找不到 $build\launcher.cs" }
New-Item -ItemType Directory -Force -Path $build | Out-Null

$appExe = Join-Path $appDir '@@PRODUCT@@.exe'
$needBuild = -not (Test-Path $appDir) -or -not (Test-Path $appExe)
if (-not $needBuild) {
    # 源码比构建产物新时自动重新构建，避免打包出旧代码
    $inputs = @()
    $inputs += Get-ChildItem (Join-Path $app 'src') -Recurse -File -ErrorAction SilentlyContinue
    $inputs += Get-ChildItem (Join-Path $app 'assets') -Recurse -File -ErrorAction SilentlyContinue
    $inputs += Get-Item (Join-Path $app 'package.json')
    $builtAt = (Get-Item $appExe).LastWriteTimeUtc
    $newer = $inputs | Where-Object { $_.LastWriteTimeUtc -gt $builtAt } | Select-Object -First 1
    if ($newer) {
        Write-Host "      [i] 源码比 release\win-unpacked 新（$($newer.Name)），需要重新构建"
        $needBuild = $true
    }
}

if ($needBuild) {
    Write-Host '[0/4] 组装文件夹版（直接复制 Electron 运行时，不依赖 electron-builder）...'
    Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

    $electronDist = Join-Path $toolchain 'node_modules\electron\dist'
    if (-not (Test-Path $tcElectron)) { throw "Electron 运行时缺失：$tcElectron" }

    # 以前这里调 electron-builder：它首次运行要联网下载 7zip / winCodeSign，
    # 在部分网络下会直接失败。其实 --win dir 要的就是「Electron 运行时 + app」，
    # 自己复制即可，离线也能打包。
    if (Test-Path $appDir) { Remove-Item $appDir -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $appDir | Out-Null
    robocopy $electronDist $appDir /E /NFL /NDL /NJH /NJS /R:1 /W:1 | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "复制 Electron 运行时失败（robocopy exit $LASTEXITCODE）" }

    $resDir = Join-Path $appDir 'resources'
    $defaultApp = Join-Path $resDir 'default_app.asar'
    if (Test-Path $defaultApp) { Remove-Item $defaultApp -Force -ErrorAction SilentlyContinue }

    # 优先用 @electron/asar 打成 app.asar；没有或失败就直接放 resources\app 文件夹
    $asarCli = Join-Path $toolchain 'node_modules\@electron\asar\bin\asar.js'
    $asarOut = Join-Path $resDir 'app.asar'
    $packed = $false
    if (Test-Path $asarCli) {
        $nodeExe = $null
        $cmdNode = Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($cmdNode) { $nodeExe = $cmdNode.Source }
        if (-not $nodeExe) {
            foreach ($p in @(
                (Join-Path $env:ProgramFiles 'nodejs\node.exe'),
                (Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe'),
                (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe')
            )) {
                if ($p -and (Test-Path $p)) { $nodeExe = $p; break }
            }
        }
        if ($nodeExe) {
            & $nodeExe $asarCli pack $app $asarOut
            if ($LASTEXITCODE -eq 0 -and (Test-Path $asarOut)) { $packed = $true }
            else {
                Write-Host "      [i] asar 打包失败（exit $LASTEXITCODE），改用文件夹方式"
                if (Test-Path $asarOut) { Remove-Item $asarOut -Force -ErrorAction SilentlyContinue }
            }
        }
    }
    if (-not $packed) {
        $appDest = Join-Path $resDir 'app'
        if (Test-Path $appDest) { Remove-Item $appDest -Recurse -Force }
        robocopy $app $appDest /E /NFL /NDL /NJH /NJS /R:1 /W:1 | Out-Null
        if ($LASTEXITCODE -ge 8) { throw "复制 app 失败（robocopy exit $LASTEXITCODE）" }
    }

    # electron.exe 改成产品名（单文件启动器按这个名字启动）。
    # 注意改的是复制到 win-unpacked 里的那份，不能动 toolchain 里的原始 electron.exe。
    $copiedExe = Join-Path $appDir 'electron.exe'
    if (-not (Test-Path $copiedExe)) { throw "复制 Electron 运行时后找不到 $copiedExe" }
    if (Test-Path $appExe) { Remove-Item $appExe -Force }
    Move-Item $copiedExe $appExe -Force
}

Write-Host '[1/4] 压缩运行环境 ...'
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path $payload) { Remove-Item $payload -Force }
[System.IO.Compression.ZipFile]::CreateFromDirectory(
    $appDir, $payload, [System.IO.Compression.CompressionLevel]::Optimal, $false)
Write-Host ("      payload.zip = {0} MB" -f [math]::Round((Get-Item $payload).Length / 1MB, 1))

Write-Host '[2/4] 计算 payload 指纹并同步版本号 ...'
$id = (Get-FileHash $payload -Algorithm SHA256).Hash.Substring(0, 16).ToLower()
Write-Host "      payload id = $id"

$appVersion = ([System.IO.File]::ReadAllText((Join-Path $app 'package.json'), [System.Text.Encoding]::UTF8) | ConvertFrom-Json).version
if ([string]::IsNullOrWhiteSpace($appVersion)) { $appVersion = '0.0.0' }
$asmVersion = if ($appVersion -match '^\d+\.\d+\.\d+') { ($appVersion -replace '[^0-9.].*$', '') + '.0' } else { '1.0.0.0' }

$infoContent = @"
// 由 tools\build-client.ps1 自动生成，请勿手工修改
internal static class PayloadInfo
{
    public const string Id = "$id";
    public const string Version = "$asmVersion";
}
"@
[System.IO.File]::WriteAllText($infoCs, $infoContent, (New-Object System.Text.UTF8Encoding($true)))

Write-Host '[3/4] 编译启动器 ...'
if (Test-Path $out) { Remove-Item $out -Force }

# csc 的 /resource: /win32icon: 在路径含空格时会解析失败（error CS2001），
# 所以先拷到一个「没有空格」的临时目录，用相对文件名编译，再把 exe 挪回去。
function New-ScratchDir {
    $cands = @(
        (Join-Path $env:SystemDrive ('CCF-Tmp\' + [guid]::NewGuid().ToString('N').Substring(0, 8))),
        (Join-Path ([System.IO.Path]::GetTempPath()) ('CCF-' + [guid]::NewGuid().ToString('N').Substring(0, 8)))
    )
    foreach ($c in $cands) {
        if (-not $c) { continue }
        if ($c -match '\s') { continue }
        try {
            New-Item -ItemType Directory -Force -Path $c -ErrorAction Stop | Out-Null
            return $c
        } catch { }
    }
    $tmp = [System.IO.Path]::GetTempPath().TrimEnd('\')
    $short = (& cmd.exe /c "for %I in ($tmp) do @echo %~sI" 2>$null | Select-Object -First 1)
    if ($short -and $short -notmatch '\s') {
        $dir = Join-Path $short ([guid]::NewGuid().ToString('N').Substring(0, 8))
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
        return $dir
    }
    throw '找不到不含空格的临时目录，请把 CloudClientForge 和输出目录放到没有空格的路径下'
}

$scratch = New-ScratchDir
try {
    Copy-Item (Join-Path $build 'launcher.cs') (Join-Path $scratch 'launcher.cs') -Force
    Copy-Item $infoCs (Join-Path $scratch 'PayloadInfo.cs') -Force
    Copy-Item $payload (Join-Path $scratch 'payload.zip') -Force
    Copy-Item (Join-Path $root 'app\assets\icon.ico') (Join-Path $scratch 'icon.ico') -Force

    Push-Location $scratch
    $cscArgs = @(
        '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/utf8output', '/codepage:65001',
        '/out:out.exe',
        '/win32icon:icon.ico',
        '/resource:payload.zip,payload.zip',
        '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll',
        '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
        'launcher.cs', 'PayloadInfo.cs'
    )
    & $csc @cscArgs
    $code = $LASTEXITCODE
    Pop-Location
    if ($code -ne 0) { throw "csc 编译失败（exit $code）" }
    Move-Item (Join-Path $scratch 'out.exe') $out -Force
} finally {
    if (Test-Path $scratch) { Remove-Item $scratch -Recurse -Force -ErrorAction SilentlyContinue }
}

Write-Host '[4/4] 完成'
$f = Get-Item $out
Write-Host ("      {0}  ({1} MB)" -f $f.FullName, [math]::Round($f.Length / 1MB, 1))
Write-Host '      首次启动解包到 %LOCALAPPDATA%\@@CACHE_ROOT@@\runtime（约 4 秒），之后约 1 秒。'