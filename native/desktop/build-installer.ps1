# Builds the Windows installer for the Qt desktop app.
# Run from the repo root on Windows with Qt's bin on PATH (windeployqt) and
# Inno Setup 6 installed (ISCC.exe found via its default location or PATH).
# Usage: powershell -File native/desktop/build-installer.ps1 [-QtBin D:\Qt\6.8.3\msvc2022_64\bin]

param(
    [string]$QtBin = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$stage = Join-Path $PSScriptRoot "deploy"

if ($QtBin -eq "") {
    $candidates = @("D:\Qt\6.8.3\msvc2022_64\bin") + (Get-ChildItem "D:\Qt" -Directory -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName "msvc2022_64\bin" })
    $QtBin = $candidates | Where-Object { Test-Path (Join-Path $_ "windeployqt.exe") } | Select-Object -First 1
}
if ($QtBin -eq "" -or -not (Test-Path (Join-Path $QtBin "windeployqt.exe"))) {
    throw "windeployqt.exe not found; pass -QtBin <path to Qt msvc bin>"
}

$iscc = @(
    "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe",
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 6\ISCC.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw "ISCC.exe not found; install Inno Setup 6" }

# Fresh stage: exe + Qt runtime, trimmed to what the app actually loads.
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force -Path $stage | Out-Null
Copy-Item (Join-Path $root "target\release\guihtop-desktop.exe") $stage
& (Join-Path $QtBin "windeployqt.exe") --no-compiler-runtime --no-translations --qmldir (Join-Path $PSScriptRoot "qml") (Join-Path $stage "guihtop-desktop.exe")
if ($LASTEXITCODE -ne 0) { throw "windeployqt failed" }

# The app uses only QtQuick/Controls Basic + Layouts + Effects; drop the rest.
$unused = @(
    "qml\QtQuick\Dialogs", "qml\QtQuick\Particles", "qml\QtQuick\VectorImage",
    "qml\QtQuick\LocalStorage", "qml\QtQml\XmlListModel", "qml\QtQuick\tooling",
    "qml\QtQuick\Controls\Material", "qml\QtQuick\Controls\Universal",
    "qml\QtQuick\Controls\Imagine", "qml\QtQuick\Controls\Fusion",
    "qml\QtQuick\Controls\NativeStyle", "qml\QtQuick\Controls\FluentWinUI3",
    "qml\QtQuick\Controls\Windows"
)
foreach ($p in $unused) {
    $full = Join-Path $stage $p
    if (Test-Path $full) { Remove-Item -Recurse -Force $full }
}
Remove-Item -Recurse -Force (Join-Path $stage "qmltooling") -ErrorAction SilentlyContinue
Copy-Item (Join-Path $root "assets\icon.ico") (Join-Path $stage "guihtop.ico")

& $iscc (Join-Path $PSScriptRoot "installer.iss")
if ($LASTEXITCODE -ne 0) { throw "ISCC failed" }
Write-Host "Installer: native\desktop\dist\installer\guihtop-*-windows-x64-setup.exe"
