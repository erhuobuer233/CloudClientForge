# 生成 CloudClientForge 自己的图标：从 lib\icon-master.png（1024×1024 设计稿）缩放，
# 输出 app\assets\icon.png(256) + icon.ico(16/24/32/48/64/128/256)。
# 设计稿换样式时只要替换 icon-master.png，不需要改脚本。
param(
    [Parameter(Mandatory = $true)][string]$OutDir
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$masterPath = Join-Path $here 'icon-master.png'
if (-not (Test-Path $masterPath)) { throw "找不到图标设计稿：$masterPath" }

$master = [System.Drawing.Image]::FromFile($masterPath)
try {
    New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

    # ---- 256×256 的 icon.png ----
    $size = 256
    $base = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($base)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($master, (New-Object System.Drawing.Rectangle(0, 0, $size, $size)))
    $g.Dispose()
    $base.Save((Join-Path $OutDir 'icon.png'), [System.Drawing.Imaging.ImageFormat]::Png)

    # ---- 多尺寸 ico ----
    $sizes = @(16, 24, 32, 48, 64, 128, 256)
    $datas = @()
    foreach ($s in $sizes) {
        $sb = New-Object System.Drawing.Bitmap($s, $s, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $sg = [System.Drawing.Graphics]::FromImage($sb)
        $sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $sg.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $sg.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
        $sg.Clear([System.Drawing.Color]::Transparent)
        $sg.DrawImage($master, (New-Object System.Drawing.Rectangle(0, 0, $s, $s)))
        $sg.Dispose()
        $ms = New-Object System.IO.MemoryStream
        $sb.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $datas += , $ms.ToArray()
        $ms.Dispose(); $sb.Dispose()
    }

    $out = New-Object System.IO.MemoryStream
    $bw = New-Object System.IO.BinaryWriter($out)
    $bw.Write([UInt16]0); $bw.Write([UInt16]1); $bw.Write([UInt16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    for ($i = 0; $i -lt $sizes.Count; $i++) {
        $s = $sizes[$i]
        $dim = if ($s -ge 256) { 0 } else { $s }
        $bw.Write([Byte]$dim); $bw.Write([Byte]$dim)
        $bw.Write([Byte]0); $bw.Write([Byte]0)
        $bw.Write([UInt16]1); $bw.Write([UInt16]32)
        $bw.Write([UInt32]$datas[$i].Length)
        $bw.Write([UInt32]$offset)
        $offset += $datas[$i].Length
    }
    foreach ($d in $datas) { $bw.Write($d) }
    $bw.Flush()
    [System.IO.File]::WriteAllBytes((Join-Path $OutDir 'icon.ico'), $out.ToArray())
    $bw.Dispose(); $out.Dispose(); $base.Dispose()
} finally {
    $master.Dispose()
}

Write-Host "      forge icon: $OutDir (来自 lib\icon-master.png，png 256 + ico 7 sizes)"
