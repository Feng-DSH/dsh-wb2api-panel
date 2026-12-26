// 控制接口自测：不碰真实网关（7863 上正跑着 DSH 自己的模型出口），
// 用一个假网关（node 复制的 wb2api-fake.exe + 假 start-wb2api.ps1）跑一遍
// status → start → status → restart → stop → status 全流程。
//
// 用法：node control-test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const ROOT = path.join(os.tmpdir(), 'wb2api-panel-test')
const FAKE_PORT = 7991
const PROXY_PORT = 7990
const EXE = 'wb2api-fake'

fs.rmSync(ROOT, { recursive: true, force: true })
fs.mkdirSync(ROOT, { recursive: true })

// 假网关：一个只在 /panel/api/overview 上回 JSON 的 HTTP 服务
fs.writeFileSync(
  path.join(ROOT, 'server.mjs'),
  `import http from 'node:http'
const startedAt = Date.now()
const key = 'test-key'
http.createServer((req, res) => {
  if (req.url.startsWith('/panel/api/overview')) {
    if (req.headers.authorization !== 'Bearer ' + key) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end('{"error":"invalid_api_key"}')
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ version: '9.9.9-test', uptime_sec: Math.round((Date.now() - startedAt) / 1000), total: 7, healthy: 5 }))
    return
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

// 把 node.exe 复制成 wb2api-fake.exe，这样 stop 的「按进程名杀」是真实路径
const nodeExe = process.execPath
const fakeExe = path.join(ROOT, EXE + '.exe')
fs.copyFileSync(nodeExe, fakeExe)
console.log('fake exe:', fakeExe)

// 环境变量必须在 import index.js 之前设好（模块顶层就读了）
process.env.WB2API_PORT = String(FAKE_PORT)
process.env.WB2API_PROXY_PORT = String(PROXY_PORT)
process.env.WB2API_EXE = EXE
process.env.WB2API_CONFIG = path.join(ROOT, 'config.json')

const mod = await import('./index.js')
mod.apply({ effect: () => {}, inject: () => {} })
await new Promise((r) => setTimeout(r, 400))

const API = `http://127.0.0.1:${PROXY_PORT}/__gateway`
async function call(path, method = 'GET') {
  const res = await fetch(API + path, { method })
  const body = await res.json()
  return body
}

function brief(state) {
  if (!state) return null
  return {
    running: state.running,
    processRunning: state.processRunning,
    pids: state.pids,
    version: state.version,
    accounts: state.accounts,
    healthError: state.healthError || undefined,
    already: state.alreadyRunning ?? state.alreadyStopped ?? undefined,
    elapsedMs: state.elapsedMs ?? undefined,
  }
}

const steps = []
async function step(label, fn) {
  const t0 = Date.now()
  const body = await fn()
  const row = { label, ok: body.ok, tookMs: Date.now() - t0, state: brief(body.state), error: body.error }
  steps.push(row)
  console.log(label, JSON.stringify(row))
  return body
}

let failures = 0
const expect = (cond, label, detail) => {
  if (!cond) {
    failures++
    console.error('FAIL:', label, detail ?? '')
  }
}

await step('status(初始)', () => call('/status')).then((b) => {
  expect(b.state.running === false, '初始应为未运行', b.state.running)
  expect(b.state.processRunning === false, '初始不应有进程', b.state.pids)
})

await step('start', () => call('/start', 'POST')).then((b) => {
  expect(b.ok === true, 'start 应成功', b.error)
  expect(b.state.running === true, 'start 后应 running', b.state.healthError)
  expect(b.state.version === '9.9.9-test', '应读到版本', b.state.version)
  expect(b.state.pids.length >= 1, '应有 pid')
})

await step('start(重复)', () => call('/start', 'POST')).then((b) => {
  expect(b.state.alreadyRunning === true, '重复 start 应告知已在运行')
})

await step('status', () => call('/status')).then((b) => {
  expect(b.state.running === true && b.state.accounts === 7, 'status 应看到 7 个账号', b.state.accounts)
})

await step('restart', () => call('/restart', 'POST')).then((b) => {
  expect(b.ok === true, 'restart 应成功', b.error)
  expect(b.state.running === true, 'restart 后应 running')
  expect(b.state.pids.length >= 1, 'restart 后应有 pid')
})

await step('stop', () => call('/stop', 'POST')).then((b) => {
  expect(b.ok === true, 'stop 应成功', b.error)
  expect(b.state.running === false, 'stop 后不应 running')
  expect(b.state.processRunning === false, 'stop 后不应有进程', b.state.pids)
})

await step('stop(重复)', () => call('/stop', 'POST')).then((b) => {
  expect(b.state.alreadyStopped === true, '重复 stop 应告知本来就没运行')
})

await step('status(收尾)', () => call('/status')).then((b) => {
  expect(b.state.running === false && b.state.processRunning === false, '收尾应为停止状态')
})

// 越权来源应被挡
const forbidden = await fetch(API + '/status', { headers: { origin: 'https://evil.example.com' } })
expect(forbidden.status === 403, '非回环 Origin 应 403', forbidden.status)

const allowed = await fetch(API + '/status', { headers: { origin: 'http://127.0.0.1:55478' } })
expect(allowed.status === 200, '回环 Origin 应放行', allowed.status)
expect(allowed.headers.get('access-control-allow-origin') === 'http://127.0.0.1:55478', 'CORS 头应回显来源')

console.log('\n==== 汇总 ====')
console.log(JSON.stringify(steps.map((s) => `${s.label}: ok=${s.ok} took=${s.tookMs}ms ${JSON.stringify(s.state)}`), null, 2))
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`)
try {
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-Process -Name ${EXE} -ErrorAction SilentlyContinue | Stop-Process -Force`])
} catch {
  /* ignore */
}
process.exit(failures === 0 ? 0 : 1)

