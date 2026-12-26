$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$wpf = Join-Path $framework 'WPF'
$csc = Join-Path $framework 'csc.exe'
if (!(Test-Path -LiteralPath $csc)) { throw '.NET Framework compiler not found.' }
$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Path $dist -Force | Out-Null
& $csc /nologo /target:winexe /platform:anycpu /optimize+ /out:"$dist\CanvasOverlayNative.exe" /win32manifest:"$root\native\app.manifest" /r:"$wpf\PresentationFramework.dll" /r:"$wpf\PresentationCore.dll" /r:"$wpf\WindowsBase.dll" /r:"$framework\System.Xaml.dll" /r:"$framework\System.Web.Extensions.dll" /r:"$framework\System.Windows.Forms.dll" /r:"$framework\System.Drawing.dll" "$root\native\CanvasOverlayNative.cs"
if ($LASTEXITCODE -ne 0) { throw 'Native build failed.' }
Get-Item -LiteralPath "$dist\CanvasOverlayNative.exe"

