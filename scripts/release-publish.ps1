<#
.SYNOPSIS
  MoMo Studio 一键全链路构建、测试、打包并发布至官网与在线自动更新源（studio.momostation.asia）

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\release-publish.ps1
  powershell -ExecutionPolicy Bypass -File .\scripts\release-publish.ps1 -SkipUpload
#>
param(
  [switch]$SkipTests,
  [switch]$SkipUpload
)

$ErrorActionPreference = 'Stop'

$AppRoot = Split-Path $PSScriptRoot -Parent
$WebRoot = Join-Path (Split-Path $AppRoot -Parent) 'momo-studio-web'
$SshKey  = Join-Path $env:USERPROFILE '.ssh\tencent_light_id_ed25519'
$Remote  = 'ubuntu@momostation.asia'

Set-Location $AppRoot

$pkg = Get-Content (Join-Path $AppRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$Version = [string]$pkg.version
$Today = (Get-Date).ToString('yyyy-MM-dd')

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  MoMo Studio v$Version 一键发布流水线" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan

Write-Host "`n[1/7] 类型检查 (npx tsc --noEmit)..." -ForegroundColor Yellow
& npx tsc --noEmit
if ($LASTEXITCODE -ne 0) { throw "TypeScript 类型检查失败" }

Write-Host "`n[2/7] 编译 Electron + Vite 生产包 (npm run build)..." -ForegroundColor Yellow
& npm run build
if ($LASTEXITCODE -ne 0) { throw "npm run build 失败" }

if (-not $SkipTests) {
  Write-Host "`n[3/7] 运行全量 10 套自动化测试..." -ForegroundColor Yellow
  $testScripts = @(
    'tests/core.test.ts',
    'tests/rag.test.ts',
    'tests/phase4.test.ts',
    'tests/v4-office-tray.test.ts',
    'tests/audit-fixes.test.ts',
    'tests/v6-upgrades.test.ts',
    'tests/thinking-gpu.test.ts',
    'tests/security-hardening.test.ts',
    'tests/codex-port-tools.test.ts',
    'tests/v8-harness-automation.test.ts'
  )
  foreach ($ts in $testScripts) {
    Write-Host "  -> $ts" -ForegroundColor DarkCyan
    & npx tsx $ts
    if ($LASTEXITCODE -ne 0) { throw "测试失败: $ts" }
  }
} else {
  Write-Host "`n[3/7] 已跳过自动化测试 (-SkipTests)" -ForegroundColor DarkYellow
}

Write-Host "`n[4/7] 打包 Windows NSIS 安装包 (electron-builder)..." -ForegroundColor Yellow
Get-Process -Name 'MoMo Studio','electron' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 500

$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'
& npx electron-builder --win --config.electronDist="node_modules/electron/dist"
if ($LASTEXITCODE -ne 0) { throw "electron-builder 打包失败" }

$LocalSetup = Join-Path $AppRoot "dist\MoMo Studio Setup $Version.exe"
$LocalBlockmap = "$LocalSetup.blockmap"
$LocalLatestYml = Join-Path $AppRoot 'dist\latest.yml'
$LocalUnpackedExe = Join-Path $AppRoot 'dist\win-unpacked\MoMo Studio.exe'

if (-not (Test-Path $LocalSetup)) { throw "未找到安装包: $LocalSetup" }
if (-not (Test-Path $LocalLatestYml)) { throw "未找到自动更新清单: $LocalLatestYml" }

$SetupBytes = (Get-Item $LocalSetup).Length
$SizeMb = [Math]::Round($SetupBytes / 1MB, 1)
$SizeText = "$SizeMb MB"
$Sha256 = (Get-FileHash -Path $LocalSetup -Algorithm SHA256).Hash.ToLowerInvariant()
$RemoteExeName = "MoMo-Studio-Setup-$Version.exe"

Write-Host "  安装包就绪: $LocalSetup ($SizeText)" -ForegroundColor Green
Write-Host "  SHA-256  : $Sha256" -ForegroundColor Green

# 更新桌面快捷方式指向最新 win-unpacked 可执行文件
if (Test-Path $LocalUnpackedExe) {
  $WshShell = New-Object -ComObject WScript.Shell
  $Shortcut = $WshShell.CreateShortcut((Join-Path $env:USERPROFILE 'Desktop\MoMo Studio.lnk'))
  $Shortcut.TargetPath = $LocalUnpackedExe
  $Shortcut.WorkingDirectory = Split-Path $LocalUnpackedExe -Parent
  $Shortcut.IconLocation = "$LocalUnpackedExe,0"
  $Shortcut.Description = "MoMo Studio v$Version"
  $Shortcut.Save()
  Write-Host "  已刷新桌面快捷方式 -> MoMo Studio v$Version" -ForegroundColor Green
}

Write-Host "`n[5/7] 同步更新官网版本号、体积与 SHA-256..." -ForegroundColor Yellow
$SiteDataPath = Join-Path $WebRoot 'src\data\siteData.ts'
if (Test-Path $SiteDataPath) {
  $content = Get-Content $SiteDataPath -Raw -Encoding UTF8
  # 使用实例方法 Regex.Replace(input, replacement, count) 仅替换 RELEASE_INFO 首处匹配，避免污染历史更新日志
  $content = ([regex]"version:\s*'[^']+'").Replace($content, "version: '$Version'", 1)
  $content = ([regex]"releaseDate:\s*'[^']+'").Replace($content, "releaseDate: '$Today'", 1)
  $content = ([regex]"installerName:\s*'[^']+'").Replace($content, "installerName: '$RemoteExeName'", 1)
  $content = ([regex]"downloadUrl:\s*'/releases/[^']+'").Replace($content, "downloadUrl: '/releases/$RemoteExeName'", 1)
  $content = ([regex]"sizeText:\s*'[^']+'").Replace($content, "sizeText: '$SizeText'", 1)
  $content = ([regex]"sha256:\s*'[^']+'").Replace($content, "sha256: '$Sha256'", 1)
  [System.IO.File]::WriteAllText($SiteDataPath, $content, (New-Object System.Text.UTF8Encoding($false)))
  Write-Host "  已更新 $SiteDataPath" -ForegroundColor Green
}

if ($SkipUpload) {
  Write-Host "`n[6/7] 已跳过线上上传 (-SkipUpload)" -ForegroundColor DarkYellow
  exit 0
}

Write-Host "`n[6/7] 构建并部署官网静态页 + 自动更新源到 $Remote ..." -ForegroundColor Yellow
Set-Location $WebRoot
& npm run build
if ($LASTEXITCODE -ne 0) { throw "官网 npm run build 失败" }

$TarPath = Join-Path $env:TEMP 'momo-studio-site.tar.gz'
if (Test-Path $TarPath) { Remove-Item $TarPath -Force }
& tar -czf $TarPath -C (Join-Path $WebRoot 'dist') .
if ($LASTEXITCODE -ne 0) { throw "tar 打包官网失败" }

Write-Host "  -> 上传官网静态包..." -ForegroundColor DarkCyan
& scp -i $SshKey -o BatchMode=yes $TarPath "${Remote}:/tmp/momo-studio-site.tar.gz"
if ($LASTEXITCODE -ne 0) { throw "上传官网 tar.gz 失败" }

Write-Host "  -> 上传安装包 $RemoteExeName ($SizeText)..." -ForegroundColor DarkCyan
& scp -i $SshKey -o BatchMode=yes $LocalSetup "${Remote}:/tmp/$RemoteExeName"
if ($LASTEXITCODE -ne 0) { throw "上传安装包失败" }

if (Test-Path $LocalBlockmap) {
  Write-Host "  -> 上传差分块映射 $RemoteExeName.blockmap..." -ForegroundColor DarkCyan
  & scp -i $SshKey -o BatchMode=yes $LocalBlockmap "${Remote}:/tmp/$RemoteExeName.blockmap"
  if ($LASTEXITCODE -ne 0) { throw "上传 blockmap 失败" }
}

Write-Host "  -> 上传更新清单 latest.yml..." -ForegroundColor DarkCyan
& scp -i $SshKey -o BatchMode=yes $LocalLatestYml "${Remote}:/tmp/latest.yml"
if ($LASTEXITCODE -ne 0) { throw "上传 latest.yml 失败" }

Write-Host "  -> 远端原子切换站点与更新源..." -ForegroundColor DarkCyan
$remoteCmd = "sudo mkdir -p /var/www/momo-studio/site_new /var/www/momo-studio/releases && sudo rm -rf /var/www/momo-studio/site_new/* && sudo tar -xzf /tmp/momo-studio-site.tar.gz -C /var/www/momo-studio/site_new && sudo mv /tmp/$RemoteExeName /var/www/momo-studio/releases/$RemoteExeName && (test -f /tmp/$RemoteExeName.blockmap && sudo mv /tmp/$RemoteExeName.blockmap /var/www/momo-studio/releases/$RemoteExeName.blockmap || true) && sudo mv /tmp/latest.yml /var/www/momo-studio/releases/latest.yml && sudo chown -R www-data:www-data /var/www/momo-studio/site_new /var/www/momo-studio/releases && sudo chmod -R a+rX /var/www/momo-studio/site_new /var/www/momo-studio/releases && sudo rm -rf /var/www/momo-studio/site_old && (test -d /var/www/momo-studio/site && sudo mv /var/www/momo-studio/site /var/www/momo-studio/site_old || true) && sudo mv /var/www/momo-studio/site_new /var/www/momo-studio/site && sudo rm -rf /var/www/momo-studio/site_old /tmp/momo-studio-site.tar.gz && sudo nginx -t && sudo systemctl reload nginx"
& ssh -i $SshKey -o BatchMode=yes $Remote $remoteCmd
if ($LASTEXITCODE -ne 0) { throw "远端原子部署失败" }
Remove-Item $TarPath -Force -ErrorAction SilentlyContinue

Write-Host "`n[7/7] 在线 HTTPS 冒烟验收..." -ForegroundColor Yellow
$homeResp   = Invoke-WebRequest -Uri 'https://studio.momostation.asia/' -UseBasicParsing -TimeoutSec 20
$remoteResp = Invoke-WebRequest -Uri 'https://studio.momostation.asia/remote/' -UseBasicParsing -TimeoutSec 20
$relayResp  = Invoke-WebRequest -Uri 'https://studio.momostation.asia/api/remote/health' -UseBasicParsing -TimeoutSec 20
$ymlResp    = Invoke-WebRequest -Uri 'https://studio.momostation.asia/releases/latest.yml' -UseBasicParsing -TimeoutSec 20
$exeHead    = Invoke-WebRequest -Uri "https://studio.momostation.asia/releases/$RemoteExeName" -Method Head -UseBasicParsing -TimeoutSec 20

Write-Host "  官网主页 : HTTP $($homeResp.StatusCode)" -ForegroundColor Green
Write-Host "  微信派活 : HTTP $($remoteResp.StatusCode) | Relay: $($relayResp.Content)" -ForegroundColor Green
Write-Host "  latest.yml: HTTP $($ymlResp.StatusCode) ($(($ymlResp.Content -split "`n")[0].Trim()))" -ForegroundColor Green
Write-Host "  安装包HEAD: HTTP $($exeHead.StatusCode) ($($exeHead.Headers['Content-Length']) bytes)" -ForegroundColor Green
Write-Host "`n============================================================" -ForegroundColor Green
Write-Host "  MoMo Studio v$Version 发布完成！" -ForegroundColor Green
Write-Host "  官网地址 : https://studio.momostation.asia/" -ForegroundColor Green
Write-Host "  更新源   : https://studio.momostation.asia/releases/" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
