# Dot-source before local commands: . .\scripts\local-env.ps1
# Portable tools stay in data/tools, outside version control.
$myzapTools = Join-Path $PSScriptRoot '../data/tools'
$myzapFfmpeg = Get-ChildItem -LiteralPath (Join-Path $myzapTools 'ffmpeg') -Directory -ErrorAction SilentlyContinue | Select-Object -First 1
$myzapToolPaths = @($myzapTools)
if ($myzapFfmpeg) { $myzapToolPaths += Join-Path $myzapFfmpeg.FullName 'bin' }
foreach ($myzapToolPath in $myzapToolPaths) {
    if ((Test-Path -LiteralPath $myzapToolPath) -and ($env:PATH -split ';') -notcontains $myzapToolPath) {
        $env:PATH = $myzapToolPath + ';' + $env:PATH
    }
}
