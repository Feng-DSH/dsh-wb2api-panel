// 并发锁回归：同时发两个 /start，第二个必须立刻回「还在执行」，而不是让页面第二下按钮石沉大海
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const ROOT = path.join(os.tmpdir(), 'wb2api-panel-busy')
const FAKE_PORT = 7995
const PROXY_PORT = 7994
const EXE = 'wb2api-busy'

fs.rmSync(ROOT, { recursive: true, force: true })
fs.mkdirSync(ROOT, { recursive: true })

fs.writeFileSync(
  path.join(ROOT, 'server.mjs'),
  `import http from 'node:http'
http.createServer((req, res) => {
  if (req.url === '/readyz') { res.writeHead(200, {'content-type':'application/json'}); res.end('{"ready":true}'); return }
  if (req.url.startsWith('/panel/api/overview')) {
    if (req.headers.authorization !== 'Bearer test-key') { res.writeHead(401); res.end('{}'); return }
    res.writeHead(200, {'content-type':'application/json'}); res.end(JSON.stringify({version:'9.9.9-busy',uptime_sec:1,total:1,healthy:1})); return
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
fs.copyFileSync(process.execPath, path.join(ROOT, EXE + '.exe'))

process.env.WB2API_PORT = String(FAKE_PORT)
process.env.WB2API_PROXY_PORT = String(PROXY_PORT)
process.env.WB2API_EXE = EXE
process.env.WB2API_CONFIG = path.join(ROOT, 'config.json')

const mod = await import('./index.js')
mod.apply({ effect: () => {}, inject: () => {} })
await new Promise((r) => setTimeout(r, 500))

const API = `http://127.0.0.1:${PROXY_PORT}/__gateway`
const post = async (p) => {
  const t0 = Date.now()
  const body = await (await fetch(API + p, { method: 'POST' })).json()
  return { ms: Date.now() - t0, body }
}

// 两个 /start 同时打过去：第一个真干活，第二个应被互斥挡住并立刻回话
const [a, b] = await Promise.all([post('/start'), post('/start')])
const first = a.body.ok === true ? a : b
const second = a.body.ok === true ? b : a
console.log('第一个:', JSON.stringify({ ok: first.body.ok, ms: first.ms, running: first.body.state?.running }))
console.log('第二个:', JSON.stringify({ ok: second.body.ok, ms: second.ms, busy: second.body.busy, busyRoute: second.body.busyRoute, error: second.body.error }))

const pass = first.body.ok === true && second.body.ok === false && second.body.busy === true && second.ms < 3000
console.log(pass ? 'CONCURRENCY-LOCK PASS' : 'CONCURRENCY-LOCK FAIL')

// 收尾
try {
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-Process -Name ${EXE} -ErrorAction SilentlyContinue | Stop-Process -Force`])
} catch { }
process.exit(pass ? 0 : 1)
