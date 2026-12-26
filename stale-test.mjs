// 僵死进程场景：进程在、端口不通 → /start 必须先清掉再拉起（这是截图那次失败的根因路径）
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

const ROOT = path.join(os.tmpdir(), 'wb2api-panel-stale')
const FAKE_PORT = 7993
const PROXY_PORT = 7992
const EXE = 'wb2api-stale'

fs.rmSync(ROOT, { recursive: true, force: true })
fs.mkdirSync(ROOT, { recursive: true })

// 假网关：/readyz + /panel/api/overview 都回，故意让 overview 认密钥
fs.writeFileSync(
  path.join(ROOT, 'server.mjs'),
  `import http from 'node:http'
http.createServer((req, res) => {
  if (req.url === '/readyz') { res.writeHead(200, {'content-type':'application/json'}); res.end('{"ready":true}'); return }
  if (req.url.startsWith('/panel/api/overview')) {
    if (req.headers.authorization !== 'Bearer test-key') { res.writeHead(401); res.end('{"error":"invalid_api_key"}'); return }
    res.writeHead(200, {'content-type':'application/json'}); res.end(JSON.stringify({version:'9.9.9-stale',uptime_sec:1,total:2,healthy:2})); return
  }
  res.writeHead(404); res.end('nope')
}).listen(${FAKE_PORT}, '127.0.0.1')
`,
)

fs.writeFileSync(path.join(ROOT, 'config.json'), JSON.stringify({ listen: ':' + FAKE_PORT, api_key: 'test-key' }, null, 2))
fs.writeFileSync(
  path.join(ROOT, 'start-wb2api.ps1'),
  `$Dir = "${ROOT}"
Start-Process -FilePath (Join-Path $Dir "${EXE}.exe") -ArgumentList "server.mjs" -WorkingDirectory $Dir -WindowStyle Hidden
`,
)

const fakeExe = path.join(ROOT, EXE + '.exe')
fs.copyFileSync(process.execPath, fakeExe)

process.env.WB2API_PORT = String(FAKE_PORT)
process.env.WB2API_PROXY_PORT = String(PROXY_PORT)
process.env.WB2API_EXE = EXE
process.env.WB2API_CONFIG = path.join(ROOT, 'config.json')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const mod = await import('./index.js')
mod.apply({ effect: () => {}, inject: () => {} })
await sleep(500)

const API = `http://127.0.0.1:${PROXY_PORT}/__gateway`
const call = async (p, m = 'GET') => (await fetch(API + p, { method: m })).json()

// 造一个"进程在但没监听端口"的僵尸
const zombie = spawn(fakeExe, ['-e', 'setInterval(()=>{},1e6)'], { detached: true, stdio: 'ignore' })
zombie.unref()
await sleep(1200)

const before = await call('/status')
console.log('before start:', JSON.stringify({
  processRunning: before.state.processRunning,
  running: before.state.running,
  pids: before.state.pids,
  healthError: before.state.healthError || undefined,
}))

const started = await call('/start', 'POST')
console.log('start:', JSON.stringify({
  ok: started.ok,
  running: started.state?.running,
  processRunning: started.state?.processRunning,
  pids: started.state?.pids,
  recycledPids: started.state?.recycledPids,
  version: started.state?.version,
  elapsedMs: started.state?.elapsedMs,
  error: started.error,
}))

const ok = started.ok === true && started.state?.running === true && Array.isArray(started.state?.recycledPids) &&
  !started.state.pids.includes(before.state.pids[0])
console.log(ok ? 'STALE-RECYCLE PASS' : 'STALE-RECYCLE FAIL')

// 收尾
try {
  const { execFileSync } = await import('node:child_process')
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-Process -Name ${EXE} -ErrorAction SilentlyContinue | Stop-Process -Force`])
} catch { }
process.exit(ok ? 0 : 1)
