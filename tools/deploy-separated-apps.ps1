param([switch]$ConfigureFunnels)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
Set-Location -LiteralPath $projectRoot
if ($ConfigureFunnels) {
  $tailnetStatus = (& tailscale status --json | ConvertFrom-Json)
  if ($LASTEXITCODE -ne 0 -or $tailnetStatus.Self.DNSName -notlike 'phuckhanhstudio.*') {
    throw 'Chỉ cập nhật Funnel trên máy Tailscale phuckhanhstudio. Chưa thay đổi cấu hình.'
  }
}
foreach ($port in @(3001, 3002)) {
  if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
    throw "Cổng $port đang có tiến trình chạy. Hãy kiểm tra tiến trình trước khi triển khai."
  }
}
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw 'Build thất bại; không đổi Funnel.' }
$runtimeDir = Join-Path $projectRoot 'data'
New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null
$nodePath = (Get-Command node).Source
$started = @()
try {
  foreach ($surface in @('approval', 'dashboard')) {
    $process = Start-Process -FilePath $nodePath -ArgumentList @('tools/start-surface.mjs', $surface) -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru `
      -RedirectStandardOutput (Join-Path $runtimeDir "$surface.stdout.log") -RedirectStandardError (Join-Path $runtimeDir "$surface.stderr.log")
    $started += @{ surface = $surface; pid = $process.Id }
  }
  foreach ($port in @(3001, 3002)) {
    $ready = $false
    for ($attempt = 0; $attempt -lt 40; $attempt++) {
      try { $response = Invoke-WebRequest -Uri "http://127.0.0.1:$port/login" -TimeoutSec 2; if ($response.StatusCode -eq 200) { $ready = $true; break } } catch { }
      Start-Sleep -Milliseconds 300
    }
    if (-not $ready) { throw "Cổng $port chưa sẵn sàng. Xem log trong data. Chưa đổi Funnel." }
  }
  $started | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $runtimeDir 'separated-apps.json') -Encoding utf8
  if ($ConfigureFunnels) {
    & tailscale serve status --json | Set-Content -LiteralPath (Join-Path $runtimeDir "tailscale-before-split-$(Get-Date -Format yyyyMMdd-HHmmss).json") -Encoding utf8
    if ($LASTEXITCODE -ne 0) { throw 'Không backup được cấu hình Tailscale; chưa đổi Funnel.' }
    & tailscale funnel --bg --yes --https=8443 http://127.0.0.1:3001
    if ($LASTEXITCODE -ne 0) { throw 'Chưa cập nhật được Funnel duyệt.' }
    & tailscale funnel --bg --yes --https=10000 http://127.0.0.1:3002
    if ($LASTEXITCODE -ne 0) { throw 'Chưa cập nhật được Funnel dashboard. Hai tiến trình vẫn đang chạy; kiểm tra tailscale funnel status.' }
  }
  Write-Output 'Duyệt: 127.0.0.1:3001. Dashboard: 127.0.0.1:3002. Hai tiến trình dùng chung dữ liệu tài khoản.'
} catch {
  Write-Error $_
  throw
}
