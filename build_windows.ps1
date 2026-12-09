$ErrorActionPreference = "Stop"

$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

# 1. Build folder & ZIP untuk Chrome / Edge / Brave
$ChromeDir = "build\chrome"
$WinOutDir = "build\windows"
$ChromeZip = Join-Path $WinOutDir "githubCache-chrome.zip"

New-Item -ItemType Directory -Force -Path $ChromeDir | Out-Null
New-Item -ItemType Directory -Force -Path $WinOutDir | Out-Null

$ManifestChrome = Get-Content -Raw -Encoding UTF8 "manifest.json" | ConvertFrom-Json
if ($ManifestChrome.PSObject.Properties["browser_specific_settings"]) {
    $ManifestChrome.PSObject.Properties.Remove("browser_specific_settings")
}

$ChromeManifestJson = ($ManifestChrome | ConvertTo-Json -Depth 10) + "`n"
[System.IO.File]::WriteAllText((Join-Path (Resolve-Path $ChromeDir) "manifest.json"), $ChromeManifestJson, $Utf8NoBom)

foreach ($File in @("popup.html", "lib-config.js", "lib-fetch.js", "lib-google.js", "lib-render.js", "popup.js")) {
    Copy-Item -Force -Path $File -Destination (Join-Path $ChromeDir $File)
}
New-Item -ItemType Directory -Force -Path (Join-Path $ChromeDir "locale") | Out-Null
Copy-Item -Force -Path "locale\en.js", "locale\id.js" -Destination (Join-Path $ChromeDir "locale")

if (Test-Path $ChromeZip) { Remove-Item -Force $ChromeZip }
Compress-Archive -Path "$ChromeDir\*" -DestinationPath $ChromeZip -CompressionLevel Optimal

# 2. Build ZIP untuk Firefox (dengan browser_specific_settings)
$FirefoxDir = "build\firefox"
$FirefoxStage = Join-Path $FirefoxDir "stage"
$FirefoxZip = Join-Path $FirefoxDir "githubCache-firefox.zip"

New-Item -ItemType Directory -Force -Path $FirefoxStage | Out-Null

$ManifestFx = Get-Content -Raw -Encoding UTF8 "manifest.json" | ConvertFrom-Json
if (-not $ManifestFx.PSObject.Properties["browser_specific_settings"]) {
    $GeckoObj = [PSCustomObject]@{
        gecko = [PSCustomObject]@{
            id = "{f3b83ae5-66b8-445b-874f-186752b9fc72}"
            strict_min_version = "109.0"
        }
    }
    $ManifestFx | Add-Member -MemberType NoteProperty -Name "browser_specific_settings" -Value $GeckoObj
}

$FxManifestJson = ($ManifestFx | ConvertTo-Json -Depth 10) + "`n"
[System.IO.File]::WriteAllText((Join-Path (Resolve-Path $FirefoxStage) "manifest.json"), $FxManifestJson, $Utf8NoBom)

foreach ($File in @("popup.html", "lib-config.js", "lib-fetch.js", "lib-google.js", "lib-render.js", "popup.js")) {
    Copy-Item -Force -Path $File -Destination (Join-Path $FirefoxStage $File)
}
New-Item -ItemType Directory -Force -Path (Join-Path $FirefoxStage "locale") | Out-Null
Copy-Item -Force -Path "locale\en.js", "locale\id.js" -Destination (Join-Path $FirefoxStage "locale")

if (Test-Path $FirefoxZip) { Remove-Item -Force $FirefoxZip }
Compress-Archive -Path "$FirefoxStage\*" -DestinationPath $FirefoxZip -CompressionLevel Optimal
Remove-Item -Recurse -Force $FirefoxStage

Write-Host "Folder Chrome siap : $ChromeDir\" -ForegroundColor Green
Write-Host "Paket Chrome ZIP   : $ChromeZip" -ForegroundColor Green
Write-Host "Paket Firefox ZIP  : $FirefoxZip" -ForegroundColor Green
Write-Host "Buka chrome://extensions -> aktifkan Developer Mode -> Load unpacked -> pilih folder $ChromeDir" -ForegroundColor Cyan
