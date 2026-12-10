# 生成 CloudClientForge 自己的图标：深色圆角方块 + 渐变「C」弧 + 播放三角
# 输出 app\assets\icon.png + icon.ico（多分辨率）
# 构图与 _tmp_icons/gen_b.py 一致（那边是设计稿，这里用 GDI+ 复刻，构建时自动生成）
param(
    [Parameter(Mandatory = $true)][string]$OutDir
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

# 超采样：先画 1024，再缩到 256（GDI+ 没有抗锯齿的多次采样，这样边缘更干净）
$S = 1024
$bmp = New-Object System.Drawing.Bitmap($S, $S)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.Clear([System.Drawing.Color]::Transparent)

function New-RoundedPath([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $p.AddArc($x, $y, $d, $d, 180, 90)
    $p.AddArc(($x + $w - $d), $y, $d, $d, 270, 90)
    $p.AddArc(($x + $w - $d), ($y + $h - $d), $d, $d, 0, 90)
    $p.AddArc($x, ($y + $h - $d), $d, $d, 90, 90)
    $p.CloseFigure()
    return $p
}

function New-RadialGlow([single]$cx, [single]$cy, [single]$radius, [System.Drawing.Color]$color) {
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddEllipse(($cx - $radius), ($cy - $radius), ($radius * 2), ($radius * 2))
    $br = New-Object System.Drawing.Drawing2D.PathGradientBrush($path)
    $transparent = [System.Drawing.Color]::FromArgb(0, $color.R, $color.G, $color.B)
    $br.CenterColor = $color
    $sc = @()
    $n = [Math]::Max(1, $path.PointCount)
    for ($i = 0; $i -lt $n; $i++) { $sc += , $transparent }
    $br.SurroundColors = $sc
    $br.SetSigmaBellShape(0.55, 0.95)
    return @{ Brush = $br; Path = $path }
}

# ---- 圆角外轮廓 ----
$pad = 10
$outer = New-RoundedPath $pad $pad ($S - 2 * $pad) ($S - 2 * $pad) ($S * 0.235)

$g.SetClip($outer, [System.Drawing.Drawing2D.CombineMode]::Replace)

# ---- 背景：深色竖向渐变 ----
$rect = New-Object System.Drawing.Rectangle(0, 0, $S, $S)
$bgTop = [System.Drawing.Color]::FromArgb(255, 34, 38, 58)
$bgBottom = [System.Drawing.Color]::FromArgb(255, 15, 17, 26)
$bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, $bgTop, $bgBottom, 90.0)
$g.FillRectangle($bgBrush, $rect)
$bgBrush.Dispose()

# ---- 两团柔光（左上偏蓝紫、右下偏粉）----
$glow1 = New-RadialGlow ($S * 0.18) ($S * 0.12) ($S * 0.85) ([System.Drawing.Color]::FromArgb(110, 116, 132, 255))
$g.FillPath($glow1.Brush, $glow1.Path)
$glow1.Brush.Dispose(); $glow1.Path.Dispose()

$glow2 = New-RadialGlow ($S * 0.88) ($S * 0.92) ($S * 0.75) ([System.Drawing.Color]::FromArgb(60, 255, 96, 184))
$g.FillPath($glow2.Brush, $glow2.Path)
$glow2.Brush.Dispose(); $glow2.Path.Dispose()

# ---- 「C」弧：渐变描边 + 圆头 ----
$inset = $S * 0.193
$arcW = $S - 2 * $inset
$arcPath = New-Object System.Drawing.Drawing2D.GraphicsPath
$arcPath.AddArc($inset, $inset, $arcW, $arcW, 40, 280)

$arcPenWidth = $S * 0.093
$gradRect = New-Object System.Drawing.Rectangle(0, 0, $S, $S)
$cStart = [System.Drawing.Color]::FromArgb(255, 150, 134, 255)
$cEnd = [System.Drawing.Color]::FromArgb(255, 86, 214, 255)
$arcBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($gradRect, $cStart, $cEnd, 45.0)
$arcPen = New-Object System.Drawing.Pen($arcBrush, $arcPenWidth)
$arcPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
$arcPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
$arcPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round

# 外发光：多描几层低透明度，模拟高斯模糊
for ($i = 3; $i -ge 1; $i--) {
    $glowPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(12, 140, 150, 255), ($arcPenWidth + $i * ($S * 0.009)))
    $glowPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $glowPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $g.DrawPath($glowPen, $arcPath)
    $glowPen.Dispose()
}

$g.DrawPath($arcPen, $arcPath)
$arcPen.Dispose(); $arcBrush.Dispose(); $arcPath.Dispose()

# ---- 播放三角（圆角用「填充 + 同色圆角描边」实现）----
$cx = $S * 0.508
$cy = $S * 0.500
$h = $S * 0.292
$w = $h * 0.90
$tri = New-Object System.Drawing.Drawing2D.GraphicsPath
$tri.AddPolygon(@(
    (New-Object System.Drawing.PointF(($cx - $w / 2 + $h * 0.06), ($cy - $h / 2))),
    (New-Object System.Drawing.PointF(($cx + $w / 2), $cy)),
    (New-Object System.Drawing.PointF(($cx - $w / 2 + $h * 0.06), ($cy + $h / 2)))
))
$tri.CloseFigure()

$playTop = [System.Drawing.Color]::FromArgb(255, 255, 255, 255)
$playBottom = [System.Drawing.Color]::FromArgb(255, 226, 232, 255)
$playBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, $playTop, $playBottom, 90.0)
$playPen = New-Object System.Drawing.Pen($playBrush, ($S * 0.022))
$playPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
$g.FillPath($playBrush, $tri)
$g.DrawPath($playPen, $tri)
$playPen.Dispose(); $playBrush.Dispose(); $tri.Dispose()

# ---- 内描边（一点点高光，让边缘更实）----
$g.ResetClip()
$edge = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(40, 255, 255, 255), 3)
$g.DrawPath($edge, $outer)
$edge.Dispose()
$g.Dispose()

# ---- 输出 ----
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

# 缩到 256 作为基准
$size = 256
$base = New-Object System.Drawing.Bitmap($size, $size)
$bg = [System.Drawing.Graphics]::FromImage($base)
$bg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$bg.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$bg.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
$bg.DrawImage($bmp, 0, 0, $size, $size)
$bg.Dispose()
$base.Save((Join-Path $OutDir 'icon.png'), [System.Drawing.Imaging.ImageFormat]::Png)

$sizes = @(16, 24, 32, 48, 64, 128, 256)
$datas = @()
foreach ($s in $sizes) {
    $sb = New-Object System.Drawing.Bitmap($s, $s)
    $sg = [System.Drawing.Graphics]::FromImage($sb)
    $sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $sg.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $sg.DrawImage($base, 0, 0, $s, $s)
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
$bw.Dispose(); $out.Dispose(); $base.Dispose(); $bmp.Dispose()

Write-Host "      forge icon: $OutDir (png + ico, $($sizes.Count) sizes, 深色 C + 播放键)"
