<#
.SYNOPSIS
  Restore a Coolify Rent3 backup (.tar.gz) into data\private\coolify_live and start the local server.

.DESCRIPTION
  - Keeps data\rent3_pool untouched; uses git-ignored data\private\coolify_live.
  - Verifies the backup and restores into a staging folder first, replacing the previous folder only on success.
  - Automatically loads optional local secrets (e.g. MASTER_CRYPTO_KEY) from data\private\coolify.env if present.

.EXAMPLE
  .\scripts\run_coolify_backup.ps1
  .\scripts\run_coolify_backup.ps1 "C:\Users\USER\Downloads\rent3_pool_20261127_133644.tar.gz"
  .\scripts\run_coolify_backup.ps1 -Latest
  .\scripts\run_coolify_backup.ps1 -Latest -RestoreOnly
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [string]$BackupFile = "",

    [switch]$Latest,

    [switch]$SyncServer,

    [string]$RemoteHost = "mqnet@192.168.219.200",

    [string]$RemotePoolDir = "/home/mqnet/BaseSaasApp/data/private/coolify_live",

    [switch]$RestoreOnly,

    [string]$TargetDir = "",

    [int]$Port = 8080
)

$ErrorActionPreference = "Stop"
try {
    [Console]::InputEncoding  = [System.Text.UTF8Encoding]::new($false)
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    $OutputEncoding           = [System.Text.UTF8Encoding]::new($false)
} catch {}

$RootDir = Split-Path -Parent $PSScriptRoot
Set-Location $RootDir

if (-not $TargetDir) {
    $TargetDir = Join-Path $RootDir "data\private\coolify_live"
} else {
    $TargetDir = [System.IO.Path]::GetFullPath($TargetDir)
}

function Get-PythonArgs {
    if (Get-Command py -ErrorAction SilentlyContinue) {
        & py -3.14 --version *> $null
        if ($LASTEXITCODE -eq 0) { return @("py", "-3.14") }
        return @("py")
    }
    if (Get-Command python -ErrorAction SilentlyContinue) {
        return @("python")
    }
    throw "Python launcher (py or python) not found."
}

$PyCmd = Get-PythonArgs
function Invoke-Py {
    param([string[]]$ScriptArgs)
    if ($PyCmd.Count -gt 1) {
        & $PyCmd[0] $PyCmd[1] @ScriptArgs
    } else {
        & $PyCmd[0] @ScriptArgs
    }
}

# Optional: load local-only secrets (e.g. MASTER_CRYPTO_KEY) from data\private\coolify.env
$EnvFile = Join-Path $RootDir "data\private\coolify.env"
if (Test-Path -LiteralPath $EnvFile) {
    $loadedKeys = @()
    foreach ($raw in (Get-Content -LiteralPath $EnvFile -Encoding UTF8)) {
        $line = $raw.Trim()
        if (-not $line -or $line.StartsWith("#")) { continue }
        $idx = $line.IndexOf("=")
        if ($idx -lt 1) { continue }
        $k = $line.Substring(0, $idx).Trim()
        $v = $line.Substring($idx + 1).Trim()
        if (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'"))) {
            $v = $v.Substring(1, $v.Length - 2)
        }
        if ($k) {
            [System.Environment]::SetEnvironmentVariable($k, $v, "Process")
            $loadedKeys += $k
        }
    }
    if ($loadedKeys.Count -gt 0) {
        Write-Host ("[ENV] Loaded from data\private\coolify.env: " + ($loadedKeys -join ", ")) -ForegroundColor Cyan
    }
}

$syncedFromUbuntu = $false
$tempSyncArchive = ""
$syncedAtLabel = ""

# Optional: Pull fresh read-only live snapshot directly from Ubuntu production server over SSH
if ($SyncServer -and -not $BackupFile) {
    $tsSync = Get-Date -Format "yyyyMMdd_HHmmss"
    $tempSyncArchive = Join-Path $env:TEMP "rent3_ubuntu_sync_${tsSync}.tar.gz"
    $tempSyncErr = Join-Path $env:TEMP "rent3_ubuntu_sync_${tsSync}.err"
    Write-Host "[SYNC] Ubuntu 운영 서버($RemoteHost)에서 최신 데이터를 읽기 전용으로 가져오는 중..." -ForegroundColor Cyan
    try {
        $sshCmd = "tar -C `"$RemotePoolDir`" --exclude='./_backups' --exclude='_backups' --exclude='*.tmp' -czf - ."
        $proc = Start-Process -FilePath "ssh" `
            -ArgumentList @("-n", "-o", "ConnectTimeout=8", "-o", "ServerAliveInterval=5", "-o", "ServerAliveCountMax=2", "-o", "BatchMode=yes", $RemoteHost, $sshCmd) `
            -RedirectStandardOutput $tempSyncArchive `
            -RedirectStandardError $tempSyncErr `
            -NoNewWindow -Wait -PassThru
        if ($proc.ExitCode -eq 0 -and (Test-Path -LiteralPath $tempSyncArchive) -and ((Get-Item -LiteralPath $tempSyncArchive).Length -gt 512)) {
            $szKb = [Math]::Round(((Get-Item -LiteralPath $tempSyncArchive).Length / 1KB), 1)
            Write-Host "[SYNC] 운영 서버 최신 스냅샷 다운로드 완료 (${szKb} KB)" -ForegroundColor Green
            $BackupFile = $tempSyncArchive
            $syncedFromUbuntu = $true
            $syncedAtLabel = Get-Date -Format "yyyy-MM-dd HH:mm"
        } else {
            $errMsg = if (Test-Path -LiteralPath $tempSyncErr) { (Get-Content -LiteralPath $tempSyncErr -Raw -ErrorAction SilentlyContinue).Trim() } else { "" }
            Write-Host "[WARN] Ubuntu 서버($RemoteHost) 동기화 실패 (exit=$($proc.ExitCode)) $errMsg" -ForegroundColor Yellow
            if (Test-Path -LiteralPath (Join-Path $TargetDir "users.json") -PathType Leaf) {
                Write-Host "       기존 PC 복사본($TargetDir)으로 계속 진행합니다." -ForegroundColor Yellow
            }
            if (Test-Path -LiteralPath $tempSyncArchive) { Remove-Item -LiteralPath $tempSyncArchive -Force -ErrorAction SilentlyContinue }
            $tempSyncArchive = ""
        }
    } catch {
        Write-Host "[WARN] Ubuntu 서버 동기화 중 오류: $_" -ForegroundColor Yellow
        if (Test-Path -LiteralPath $tempSyncArchive) { Remove-Item -LiteralPath $tempSyncArchive -Force -ErrorAction SilentlyContinue }
        $tempSyncArchive = ""
    } finally {
        if (Test-Path -LiteralPath $tempSyncErr) { Remove-Item -LiteralPath $tempSyncErr -Force -ErrorAction SilentlyContinue }
    }
}

# Auto-pick latest backup from Downloads if -Latest OR if TargetDir has no restored data yet
$targetUsersJson = Join-Path $TargetDir "users.json"
$needsInitialRestore = (-not $BackupFile) -and (-not (Test-Path -LiteralPath $targetUsersJson -PathType Leaf))
if (($Latest -or $needsInitialRestore) -and -not $BackupFile) {
    $downloads = Join-Path $env:USERPROFILE "Downloads"
    $candidates = @()
    if (Test-Path -LiteralPath $downloads) {
        $candidates += Get-ChildItem -LiteralPath $downloads -Filter "rent3_backup_*.tar.gz" -File -ErrorAction SilentlyContinue
        $candidates += Get-ChildItem -LiteralPath $downloads -Filter "rent3_pool_*.tar.gz" -File -ErrorAction SilentlyContinue
    }
    if ($candidates.Count -eq 0) {
        if ($needsInitialRestore) {
            throw "로컬 Coolify 테스트 데이터($TargetDir)가 아직 없습니다. 먼저 '1_백업_다운로드.bat'로 Coolify 백업을 Downloads에 받은 뒤 다시 실행해 주세요."
        }
        throw "No rent3_backup_*.tar.gz or rent3_pool_*.tar.gz backup found in $downloads"
    }
    $picked = $candidates | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    $BackupFile = $picked.FullName
    Write-Host "[AUTO] Latest backup selected: $BackupFile" -ForegroundColor Cyan
}

# Check port BEFORE touching any files so a running server cannot re-create empty JSON files during swap!
$portBusy = $false
try {
    $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    if ($conns) { $portBusy = $true }
} catch {
    $portBusy = $false
}
if ($portBusy) {
    Write-Host "[ERROR] Port $Port is already in use! Stop the running server (Ctrl+C) BEFORE restoring or starting." -ForegroundColor Red
    Write-Host "        (실행 중인 서버를 끄지 않고 복구하면 브라우저 요청이 빈 폴더를 덮어쓸 수 있어 중단했습니다.)" -ForegroundColor Yellow
    exit 1
}

function Test-PortBindable {
    param([int]$TestPort)
    $listener = $null
    try {
        $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Any, $TestPort)
        $listener.Start()
        return $true
    } catch {
        return $false
    } finally {
        if ($listener) { try { $listener.Stop() } catch {} }
    }
}

if (-not $RestoreOnly -and -not (Test-PortBindable -TestPort $Port)) {
    $origPort = $Port
    $pickedPort = 0
    foreach ($cand in @(8888, 9080, 9000, 18080, 28080, 3080, 5080)) {
        if ($cand -eq $origPort) { continue }
        $busy = Get-NetTCPConnection -LocalPort $cand -State Listen -ErrorAction SilentlyContinue
        if (-not $busy -and (Test-PortBindable -TestPort $cand)) {
            $pickedPort = $cand
            break
        }
    }
    if ($pickedPort -gt 0) {
        Write-Host "[WARN] 포트 $origPort 이(가) Windows 시스템 예약(winnat/Hyper-V)에 차단되어 포트 $pickedPort 로 자동 전환합니다." -ForegroundColor Yellow
        Write-Host "       (8080을 다시 쓰려면 관리자 PowerShell에서: net stop winnat; net start winnat)" -ForegroundColor DarkYellow
        $Port = $pickedPort
    } else {
        Write-Host "[ERROR] 포트 $origPort 및 대체 포트 모두 바인딩할 수 없습니다. 관리자 PowerShell에서 'net stop winnat; net start winnat' 실행 후 다시 시도해 주세요." -ForegroundColor Red
        exit 1
    }
}

# Remove legacy dev sample folder (data\rent3_pool) if still present; local tests always use isolated coolify_live copy
$legacySampleDir = Join-Path $RootDir "data\rent3_pool"
if (($TargetDir -ne $legacySampleDir) -and (Test-Path -LiteralPath $legacySampleDir)) {
    Write-Host "[CLEAN] Removing unused legacy dev sample folder: data\rent3_pool" -ForegroundColor DarkGray
    Remove-Item -LiteralPath $legacySampleDir -Recurse -Force -ErrorAction SilentlyContinue
}

# If backup file provided: verify -> restore to staging -> safe swap with rollback
if ($BackupFile) {
    $BackupPath = [System.IO.Path]::GetFullPath($BackupFile)
    if (-not (Test-Path -LiteralPath $BackupPath -PathType Leaf)) {
        throw "Backup file not found: $BackupPath"
    }

    Write-Host "[1/3] Verifying backup: $BackupPath" -ForegroundColor Yellow
    Invoke-Py @("scripts\rent3_backup.py", "--verify", $BackupPath)
    if ($LASTEXITCODE -ne 0) {
        throw "Backup verification failed. Existing folder was left untouched."
    }

    $parentDir = Split-Path -Parent $TargetDir
    if (-not (Test-Path -LiteralPath $parentDir)) {
        New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
    }
    $ts = Get-Date -Format "yyyyMMdd_HHmmss"
    $stagingDir = "${TargetDir}_staging_${ts}"
    $prevDir = "${TargetDir}_prev_${ts}"
    $movedPrev = $false
    try {
        Write-Host "[2/3] Restoring into staging dir: $stagingDir" -ForegroundColor Yellow
        Invoke-Py @("scripts\rent3_backup.py", "--restore", $BackupPath, "--to", $stagingDir)
        if ($LASTEXITCODE -ne 0) {
            throw "Backup restore failed."
        }

        if (Test-Path -LiteralPath $TargetDir) {
            Write-Host "[3/3] Swapping folder safely (preserving rollback copy)..." -ForegroundColor Yellow
            Move-Item -LiteralPath $TargetDir -Destination $prevDir
            $movedPrev = $true
        }
        Move-Item -LiteralPath $stagingDir -Destination $TargetDir
        if ($movedPrev -and (Test-Path -LiteralPath $prevDir)) {
            Remove-Item -LiteralPath $prevDir -Recurse -Force -ErrorAction SilentlyContinue
        }
        Write-Host "[OK] Restored successfully to: $TargetDir" -ForegroundColor Green
    } catch {
        if ($movedPrev -and -not (Test-Path -LiteralPath $TargetDir) -and (Test-Path -LiteralPath $prevDir)) {
            Write-Host "[ROLLBACK] Restoring previous folder: $prevDir -> $TargetDir" -ForegroundColor Yellow
            Move-Item -LiteralPath $prevDir -Destination $TargetDir -ErrorAction SilentlyContinue
        }
        if (Test-Path -LiteralPath $stagingDir) {
            Remove-Item -LiteralPath $stagingDir -Recurse -Force -ErrorAction SilentlyContinue
        }
        throw
    } finally {
        if ($tempSyncArchive -and (Test-Path -LiteralPath $tempSyncArchive)) {
            Remove-Item -LiteralPath $tempSyncArchive -Force -ErrorAction SilentlyContinue
        }
    }
}

if (-not (Test-Path -LiteralPath $TargetDir -PathType Container)) {
    throw "Restored folder not found: $TargetDir. Pass a backup .tar.gz path or use -Latest."
}

if ($RestoreOnly) {
    Write-Host "[OK] Restore complete (-RestoreOnly). Run server with:" -ForegroundColor Green
    Write-Host "  .\scripts\run_coolify_backup.ps1" -ForegroundColor White
    exit 0
}

if (-not $syncedAtLabel) {
    $metaFile = Join-Path $TargetDir "buildings.json"
    if (Test-Path -LiteralPath $metaFile) {
        $syncedAtLabel = (Get-Item -LiteralPath $metaFile).LastWriteTime.ToString("yyyy-MM-dd HH:mm") + " (기존 PC 복사본)"
    } else {
        $syncedAtLabel = Get-Date -Format "yyyy-MM-dd HH:mm"
    }
}

$env:RENT3_POOL_DIR = $TargetDir
$env:RENT3_DEMO_SEED = "0"
$env:RENT3_PC_TEST_MODE = "1"
$env:RENT3_PC_TEST_SYNCED_AT = $syncedAtLabel
$cryptoStatus = if ($env:MASTER_CRYPTO_KEY -or $env:RENT3_CRYPTO_KEY) { "SET" } else { "NOT SET (optional: data\private\coolify.env)" }

$lanIps = @()
$tsIps = @()
try {
    $allV4 = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" }
    foreach ($entry in $allV4) {
        $alias = [string]$entry.InterfaceAlias
        if ($alias -match "Tailscale") {
            $tsIps += $entry
        } elseif ($alias -notmatch "vEthernet|WSL|Hyper-V|Docker|Virtual|VMware|VirtualBox|Loopback") {
            $lanIps += $entry
        }
    }
} catch {}

Write-Host "============================================================" -ForegroundColor Yellow
Write-Host " [PC 테스트 모드] Ubuntu 운영 서버 복사본 (테스트 후 폐기)" -ForegroundColor Yellow
Write-Host " - 운영 서버 영향 : 없음 (rent3.chicvill.store 와 완전 격리)" -ForegroundColor White
Write-Host " - 데이터 동기화  : $syncedAtLabel" -ForegroundColor White
Write-Host " - PC 복사본 폴더 : $TargetDir" -ForegroundColor DarkGray
Write-Host "------------------------------------------------------------" -ForegroundColor Yellow
Write-Host " - PC 포털 접속   : http://localhost:$Port/rent3/" -ForegroundColor Cyan
Write-Host " - PC 임대인 앱   : http://localhost:$Port/rent3_lessor/" -ForegroundColor Cyan
if ($lanIps.Count -gt 0) {
    foreach ($ip in $lanIps) {
        Write-Host (" - 폰 포털 접속   : http://{0}:{1}/rent3/  ({2})" -f $ip.IPAddress, $Port, $ip.InterfaceAlias) -ForegroundColor Green
        Write-Host (" - 폰 임대인 앱   : http://{0}:{1}/rent3_lessor/" -f $ip.IPAddress, $Port) -ForegroundColor Green
    }
} else {
    Write-Host " - 폰 접속 주소   : (LAN IP 감지 안 됨 — ipconfig 확인)" -ForegroundColor DarkGray
}
foreach ($ts in $tsIps) {
    Write-Host (" - Tailscale      : http://{0}:{1}/rent3/  (고정 IP)" -f $ts.IPAddress, $Port) -ForegroundColor Yellow
}
Write-Host " - Crypto Key     : $cryptoStatus" -ForegroundColor DarkGray
Write-Host "============================================================" -ForegroundColor Yellow

Invoke-Py @("run.py", "--port", "$Port")
exit $LASTEXITCODE
