# wb2api-panel doctor —— 面板「开启失败 / 连不上」的一步定位脚本
#
# 检查链路：DSH 同源路由(/__wb2api) → 反代(7864) → 网关(7862) → 进程与配置文件
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\doctor.ps1
#   powershell ... -File .\doctor.ps1 -PanelDir 'D:\Agent\API\WorkBuddy2API\WorkBuddy2API Panel\wb2api-panel-v1.15.3-windows-amd64'
#
# 只读：不改配置、不启停进程。

[CmdletBinding()]
param(
  [string]$PanelDir = $(if ($env:WB2API_PANEL_DIR) { $env:WB2API_PANEL_DIR } else { 'D:\Agent\API\WorkBuddy2API\WorkBuddy2API Panel\wb2api-panel-v1.15.3-windows-amd64' }),
  [int]$GatewayPort = $(if ($env:WB2API_PORT) { [int]$env:WB2API_PORT } else { 7863 }),
  [int]$ProxyPort = 7864,
  # 0 = 自动探测：DSH 每次启动 GUI 端口都会变（50774、65081…），写死就会误报
  [int]$DshPort = 0
)

$ErrorActionPreference = 'Continue'
$rows = @()

function Http([string]$Url, [int]$TimeoutMs = 4000) {
  try {
    $req = [System.Net.HttpWebRequest]::Create($Url)
    $req.Proxy = $null
    $req.Timeout = $TimeoutMs
    $req.ReadWriteTimeout = $TimeoutMs
    $resp = $req.GetResponse()
    $code = [int]$resp.StatusCode
    $sr = New-Object System.IO.StreamReader($resp.GetResponseStream())
    $text = $sr.ReadToEnd()
    $sr.Close(); $resp.Close()
    return [pscustomobject]@{ ok = $true; code = $code; text = $text; error = '' }
  } catch [System.Net.WebException] {
    $r = $_.Exception.Response
    if ($r) {
      $code = [int]$r.StatusCode
      $sr = New-Object System.IO.StreamReader($r.GetResponseStream())
      $text = $sr.ReadToEnd()
      $sr.Close()
      return [pscustomobject]@{ ok = $false; code = $code; text = $text; error = $_.Exception.Message }
    }
    return [pscustomobject]@{ ok = $false; code = 0; text = ''; error = $_.Exception.Message }
  } catch {
    return [pscustomobject]@{ ok = $false; code = 0; text = ''; error = $_.Exception.Message }
  }
}

function Add-Row([string]$Item, [bool]$Pass, [string]$Detail) {
  $script:rows += [pscustomobject]@{ 检查 = $Item; 结果 = $(if ($Pass) { 'OK  ' } else { 'FAIL' }); 详情 = $Detail }
}

function Listen-Owners([int]$Port) {
  $out = @()
  try {
    $pids = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique
    foreach ($p in $pids) {
      $proc = Get-Process -Id $p -ErrorAction SilentlyContinue
      $path = ''
      try { $path = $proc.Path } catch { }
      $out += [pscustomobject]@{ pid = $p; name = $proc.ProcessName; path = $path }
    }
  } catch { }
  return $out
}

# DSH 的 GUI 端口每次启动都可能变，从宿主进程占的监听端口里找哪个响应 /__wb2api/status
# 注意：宿主进程名实际是「DeepSeek H…」（16 字符带空格），Get-Process -Name 精确匹配会一个都拿不到
function Find-DshPort {
  $pids = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like 'DeepSeek*' } | Select-Object -ExpandProperty Id)
  if ($pids.Count -eq 0) { return 0 }
  $ports = @()
  try {
    $ports = @(Get-NetTCPConnection -State Listen -ErrorAction Stop |
      Where-Object { $pids -contains [int]$_.OwningProcess } |
      Select-Object -ExpandProperty LocalPort -Unique)
  } catch { return 0 }
  foreach ($p in ($ports | Sort-Object)) {
    $r = Http "http://127.0.0.1:$p/__wb2api/status"
    if ($r.code -eq 200 -and $r.text -match '"ok"\s*:\s*true') { return $p }
  }
  return 0
}

# 1) 网关端口与就绪
$ready = Http "http://127.0.0.1:$GatewayPort/readyz"
Add-Row "网关 /readyz (:$GatewayPort)" ($ready.ok -and $ready.code -eq 200) ("HTTP " + $ready.code + " " + ($ready.text -replace '\s+', ' ') + $ready.error)

$health = Http "http://127.0.0.1:$GatewayPort/healthz"
Add-Row "网关 /healthz (:$GatewayPort)" ($health.ok -and $health.code -eq 200) ("HTTP " + $health.code + " " + ($health.text -replace '\s+', '') + $health.error)

$ov = Http "http://127.0.0.1:$GatewayPort/panel/api/overview"
Add-Row "网关 /panel/api/overview" ($ov.code -eq 200 -or $ov.code -eq 401) ("HTTP " + $ov.code + $(if ($ov.code -eq 401) { '（未带密钥，正常）' } else { '' }))

# 2) 反代
$gw = Http "http://127.0.0.1:$ProxyPort/__gateway/status"
$gwJson = $null
if ($gw.ok -and $gw.code -eq 200) { try { $gwJson = $gw.text | ConvertFrom-Json } catch { } }
Add-Row "反代 /__gateway/status (:$ProxyPort)" ($null -ne $gwJson -and $gwJson.ok) ("HTTP " + $gw.code + $(if ($gwJson) { ' running=' + $gwJson.state.running + ' pid=' + ($gwJson.state.pids -join ',') } else { ' ' + $gw.error }))

# 3) DSH 同源路由（端口自动探测）
$dshPortResolved = $DshPort
if (-not $dshPortResolved) { $dshPortResolved = Find-DshPort }
if (-not $dshPortResolved) {
  Add-Row 'DSH 同源 /__wb2api/status' $false '没找到 DSH 的监听端口（宿主没起？）——同源路由这条通道用不了，只能走 :7864 直连'
} else {
  $so = Http "http://127.0.0.1:$dshPortResolved/__wb2api/status"
  $soJson = $null
  if ($so.ok -and $so.code -eq 200) { try { $soJson = $so.text | ConvertFrom-Json } catch { } }
  Add-Row ("DSH 同源 /__wb2api/status (:$dshPortResolved)") ($null -ne $soJson -and $soJson.ok) ("HTTP " + $so.code + $(if ($soJson) { ' running=' + $soJson.state.running } elseif ($so.code -eq 404) { '（路由没注册：宿主没加载新版 index.js，重启 DSH 后生效）' } else { ' ' + $so.error }))
}

# 4) 进程与端口归属
$procs = @(Get-Process -Name 'wb2api' -ErrorAction SilentlyContinue)
$procDetail = if ($procs.Count -eq 0) { '没有 wb2api 进程' } else {
  ($procs | ForEach-Object {
    $pth = ''
    try { $pth = $_.Path } catch { }
    "pid=$($_.Id) start=$($_.StartTime.ToString('HH:mm:ss')) path=$pth"
  }) -join ' ; '
}
Add-Row 'wb2api 进程' ($procs.Count -gt 0) $procDetail

$own = @(Listen-Owners $GatewayPort)
Add-Row "端口 $GatewayPort 监听者" ($own.Count -gt 0) (($own | ForEach-Object { "pid=$($_.pid) $($_.name) $($_.path)" }) -join ' ; ')
$ownP = @(Listen-Owners $ProxyPort)
Add-Row "端口 $ProxyPort 监听者" ($ownP.Count -gt 0) (($ownP | ForEach-Object { "pid=$($_.pid) $($_.name)" }) -join ' ; ')

# 5) 配置文件
$cfgPath = Join-Path $PanelDir 'config.json'
if (Test-Path $cfgPath) {
  try {
    $cfg = Get-Content -Raw -Encoding UTF8 $cfgPath | ConvertFrom-Json
    $keyOk = [bool]($cfg.api_key -and $cfg.api_key.Length -gt 8)
    Add-Row 'config.json' ($keyOk -and ($cfg.listen -like "*:$GatewayPort")) ("listen=" + $cfg.listen + " api_key=" + $(if ($keyOk) { '已设置(' + $cfg.api_key.Length + '字符)' } else { '缺失/过短' }))
  } catch {
    Add-Row 'config.json' $false ('解析失败：' + $_.Exception.Message)
  }
} else {
  Add-Row 'config.json' $false "不存在：$cfgPath"
}

# 6) 上一次启动脚本的结果
$resFile = Join-Path $PanelDir 'data\runtime-logs\start.result.txt'
if (Test-Path $resFile) {
  $last = (Get-Content $resFile -Tail 1 -ErrorAction SilentlyContinue)
  Add-Row '上次启动脚本记录' ($last -match 'started|already-ready') ($last -replace '\s+', ' ').Substring(0, [Math]::Min(400, ($last -replace '\s+', ' ').Length))
} else {
  Add-Row '上次启动脚本记录' $false '没有 start.result.txt（还是老版 start-wb2api.ps1）'
}

$rows | Format-Table -AutoSize -Wrap

$fails = @($rows | Where-Object { $_.结果 -eq 'FAIL' }).Count
Write-Host ''
if ($fails -eq 0) {
  Write-Host '结论：链路全通（同源路由 + 反代 + 网关 + 进程 + 配置）。' -ForegroundColor Green
} else {
  Write-Host ("结论：$fails 项 FAIL。按顺序看：网关 /readyz → 端口监听者 → 上次启动脚本记录。") -ForegroundColor Yellow
  Write-Host '  网关不通：跑 start-wb2api.ps1（会自检并打印失败原因），再看 data\runtime-logs\start.err.log'
  Write-Host '  同源路由 404：宿主没加载新版 index.js → 重启 DSH'
  Write-Host '  反代没监听：7864 被别的进程占了 → 看上面「端口 7864 监听者」'
}
