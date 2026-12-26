// dsh-wb2api-panel — 宿主半边
//
// 干两件事：
//   A. 在 127.0.0.1:7864 起一个反代，指向本机 WorkBuddy2API 面板 127.0.0.1:7863。
//      面板发的是 `X-Frame-Options: DENY` + CSP `frame-ancestors 'none'`，不处理的话
//      DSH 页面里的 iframe 会被浏览器直接拒绝。这里照 dsh-artex-panel 的做法剥掉，
//      并顺手补三件事：
//        1. 客户端没带 Authorization 时自动补 `Bearer <api_key>`（密钥从面板自己的
//           config.json 读），嵌进 DSH 就是已登录态；
//        2. 去掉 accept-encoding，后面要动响应体时不用解压；
//        3. Location 里的 7863 改写成 7864，别把 iframe 顶去被 DENY 的那个源。
//   B. 在同一个端口上开 `/__gateway/*` 控制接口：查状态、启动、停止、重启网关进程。
//      网页侧跨端口调（GUI 在别的端口），所以这几个接口自己发 CORS 头。
//
// 为什么单独一个端口而不是挂宿主 webServer 的路径前缀：面板前端用绝对路径
// （/panel/*、/panel/api/*），挂在 /wb2api 前缀下会 404；独立端口让根就等于面板的根。

import http from 'node:http'
import net from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'

export const name = 'dsh-wb2api-panel'

const UP_HOST = '127.0.0.1'
const UP_PORT = Number(process.env.WB2API_PORT || 7863)
const LISTEN_PORT = Number(process.env.WB2API_PROXY_PORT || 7864)
/** 网关进程名（stop 只按这个认，绝不按端口 pid 盲杀）。 */
const EXE_NAME = String(process.env.WB2API_EXE || 'wb2api').replace(/\.exe$/i, '')
const CONTROL_PREFIX = '/__gateway'
/** DSH 页面同源的控制前缀：挂在宿主 webServer 上，浏览器不用跨端口、不用 CORS、不用预检。 */
const SAME_ORIGIN_PREFIX = '/__wb2api'
const START_TIMEOUT_MS = 45000
const STOP_TIMEOUT_MS = 20000
/** 启动脚本自己做就绪自检，插件这边等它的上限要更长一点。 */
const START_SCRIPT_TIMEOUT_MS = 60000

const CONFIG_ROOTS = [
  process.env.WB2API_CONFIG ? path.dirname(process.env.WB2API_CONFIG) : '',
  'D:/Agent/API/WorkBuddy2API',
  'D:/wb2api',
  'C:/wb2api',
  path.join(os.homedir(), 'wb2api'),
].filter(Boolean)

let server = null
/** 反代端口起不来时记下原因，/status 里带出去，别只剩浏览器一句 Failed to fetch。 */
let listenError = ''
/** 控制动作互斥：同一时刻只跑一个 start/stop/restart，第二个立刻回「前一个还在跑」。 */
let controlBusy = null
/** 上一次 stop 结束的时间：stop 完立刻 start 时，进程可能还没从表里消失，别再等一轮。 */
let lastStopAt = 0

/* ────────────────────────── api_key / 目录定位 ────────────────────────── */

let configPath = process.env.WB2API_CONFIG || ''
let keyCache = { key: '', at: 0 }

function looksLikePanelConfig(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8')
    if (!raw.includes('api_key')) return false
    const doc = JSON.parse(raw)
    if (typeof doc !== 'object' || doc === null) return false
    const listen = typeof doc.listen === 'string' ? doc.listen : ''
    // listen 形如 ":7863" / "0.0.0.0:7863"；端口对不上说明不是这个实例的配置
    return listen === '' || listen.endsWith(`:${UP_PORT}`)
  } catch {
    return false
  }
}

function walkForConfig(dir, depth) {
  if (depth < 0) return ''
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return ''
  }
  for (const e of entries) {
    if (e.isFile() && e.name === 'config.json') {
      const file = path.join(dir, e.name)
      if (looksLikePanelConfig(file)) return file
    }
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue
    if (e.name === 'node_modules' || e.name === '.git' || e.name === 'data') continue
    const hit = walkForConfig(path.join(dir, e.name), depth - 1)
    if (hit) return hit
  }
  return ''
}

function findConfig() {
  if (configPath && fs.existsSync(configPath)) return configPath
  for (const root of CONFIG_ROOTS) {
    const hit = walkForConfig(root, 3)
    if (hit) {
      configPath = hit
      console.log(`[dsh-wb2api-panel] 用配置文件 ${hit}`)
      return hit
    }
  }
  return ''
}

function readKey() {
  const now = Date.now()
  if (keyCache.at && now - keyCache.at < 5000) return keyCache.key
  let key = ''
  const file = findConfig()
  if (file) {
    try {
      const doc = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (typeof doc.api_key === 'string') key = doc.api_key.trim()
    } catch {
      key = ''
    }
  }
  keyCache = { key, at: now }
  return key
}

/* ────────────────────────── 网关进程控制 ────────────────────────── */

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 跑一段 PowerShell，拿 stdout（失败也返回结果，不抛）。 */
function ps(script, timeoutMs = 20000) {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 1 << 20 },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          stdout: String(stdout || '').trim(),
          stderr: String(stderr || '').trim(),
          error: error ? error.message : '',
        })
      },
    )
  })
}

/** 错误文本带上 errno，别只剩一句 fetch failed。 */
function errText(error) {
  if (!error) return ''
  const msg = error.message ? String(error.message) : String(error)
  const code = error.cause && (error.cause.code || error.cause.errno)
  return code ? `${msg}（${code}）` : msg
}

/** 回环 HTTP GET → JSON。显式不经过任何代理，避免 127.0.0.1 被 Clash 之类接管。 */
async function httpJson(url, headers = {}, timeoutMs = 4000) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) })
  const text = await res.text().catch(() => '')
  let body = null
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = null
    }
  }
  return { status: res.status, ok: res.ok, body, text }
}

/**
 * 网关可用吗？
 * 1) `/readyz`：不要密钥，只回答「端口活着且服务就绪」，能把「进程没起 / 端口被占」
 *    和「api_key 不对」这两类失败分开；
 * 2) `/panel/api/overview`：补版本与账号数，401/403 只记一条 authError——
 *    密钥一丢就永远不 running、开关死活点不开，是之前的坑。
 */
async function probeGateway() {
  const base = `http://${UP_HOST}:${UP_PORT}`
  const ready = await httpJson(`${base}/readyz`, { accept: 'application/json' }, 3000)
  const readyOk = ready.ok && (!ready.body || ready.body.ready !== false)

  let overview = null
  let authError = ''
  const key = readKey()
  if (!key) {
    authError = '没定位到 config.json / api_key，账号信息读不到'
  } else {
    try {
      const r = await httpJson(`${base}/panel/api/overview`, {
        accept: 'application/json',
        authorization: `Bearer ${key}`,
      })
      if (r.ok && r.body && typeof r.body === 'object') overview = r.body
      else if (r.status === 401 || r.status === 403) authError = `overview 鉴权失败 HTTP ${r.status}`
      else authError = `overview 返回 HTTP ${r.status}`
    } catch (error) {
      authError = `overview 请求失败：${errText(error)}`
    }
  }

  if (!readyOk && !overview) {
    throw new Error(`面板没就绪（readyz HTTP ${ready.status}${authError ? '，' + authError : ''}）`)
  }
  return { ready: readyOk || Boolean(overview), readyz: ready.body || null, overview, authError }
}

/** wb2api.exe 的进程列表（只认进程名，避免误杀别的 pid）。 */
async function listProcesses() {
  const r = await ps(
    `Get-Process -Name ${EXE_NAME} -ErrorAction SilentlyContinue | ForEach-Object { "{0}|{1}" -f $_.Id, $_.StartTime.ToString("o") }`,
  )
  return r.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [pid, startedAt] = line.split('|')
      return { pid: Number(pid), startedAt: startedAt || '' }
    })
    .filter((p) => Number.isFinite(p.pid))
}

function gatewayPaths() {
  const file = findConfig()
  const dir = file ? path.dirname(file) : ''
  return {
    configPath: file || '',
    dir,
    exe: dir ? path.join(dir, `${EXE_NAME}.exe`) : '',
    startScript: dir ? path.join(dir, 'start-wb2api.ps1') : '',
  }
}

/** 一次完整快照：进程 + 服务健康 + 面板信息。 */
export async function gatewayStatus() {
  const paths = gatewayPaths()
  const procs = await listProcesses()

  let probe = null
  let healthError = ''
  try {
    probe = await probeGateway()
  } catch (error) {
    healthError = errText(error)
  }
  const overview = probe && probe.overview ? probe.overview : null

  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  return {
    port: UP_PORT,
    proxyPort: LISTEN_PORT,
    running: probe !== null,
    /** /readyz 的结果：true 表示端口活着且服务自检通过 */
    ready: probe ? probe.ready : false,
    /** 能读到 overview 才算拿到了账号信息（密钥缺失/错时会空） */
    accountInfoAvailable: overview !== null,
    keyError: probe ? probe.authError : '',
    proxyError: listenError,
    logError: lastLogError,
    /** 当前正在跑哪个控制动作（页面据此显示进度、而不是把按钮永久禁用） */
    busyRoute: controlBusy ? controlBusy.route : '',
    busySecs: controlBusy ? Math.round((Date.now() - controlBusy.since) / 1000) : 0,
    processRunning: procs.length > 0,
    pids: procs.map((p) => p.pid),
    startedAt: procs.length === 1 ? procs[0].startedAt : '',
    version: overview && overview.version ? String(overview.version) : '',
    uptimeSec: num(overview && overview.uptime_sec),
    accounts: num(overview && overview.total),
    healthy: num(overview && overview.healthy),
    cooling: num(overview && overview.cooling),
    paused: num(overview && overview.paused),
    disabled: num(overview && overview.disabled),
    configPath: paths.configPath,
    dir: paths.dir,
    exe: paths.exe,
    exeExists: paths.exe ? fs.existsSync(paths.exe) : false,
    startScript: paths.startScript,
    startScriptExists: paths.startScript ? fs.existsSync(paths.startScript) : false,
    healthError,
    keyFound: !!readKey(),
  }
}

/** 启动脚本把结果写在这里（改过的 start-wb2api.ps1 才有），失败时带进错误消息。 */
/** 最近一次日志写入失败的原因（/status 带出去，方便判断是不是目录权限问题） */
let lastLogError = ''

/**
 * 控制动作落一份可回放的日志。主路径写面板目录 data/runtime-logs/control.log，
 * 写不进去就退回 ~/.dsh/logs/wb2api-panel.log，并把原因记下来给 /status。
 */
function controlLog(text) {
  const line = `${new Date().toISOString()} ${String(text).replace(/\s+/g, ' ')}\n`
  const targets = []
  try {
    const dir = gatewayPaths().dir
    if (dir) targets.push(path.join(dir, 'data', 'runtime-logs', 'control.log'))
  } catch { /* ignore */ }
  targets.push(path.join(os.homedir(), '.dsh', 'logs', 'wb2api-panel.log'))

  for (const file of targets) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      try {
        if (fs.statSync(file).size > 512 * 1024) {
          fs.writeFileSync(file, fs.readFileSync(file, 'utf8').slice(-256 * 1024))
        }
      } catch {
        /* 文件还不存在 */
      }
      fs.appendFileSync(file, line)
      lastLogError = file === targets[targets.length - 1] && targets.length > 1 ? `主路径写入失败，已退回 ${file}` : ''
      return
    } catch (error) {
      lastLogError = `${file}: ${error && (error.code || error.message) ? error.code || error.message : error}`
    }
  }
}

function startHintText() {
  const dir = gatewayPaths().dir
  if (!dir) return ''
  try {
    const raw = fs.readFileSync(path.join(dir, 'data', 'runtime-logs', 'start.result.txt'), 'utf8').trim()
    return raw ? `；启动脚本记录：${raw.slice(-500)}` : ''
  } catch {
    return ''
  }
}

export async function gatewayStart() {
  const before = await gatewayStatus()
  if (before.running) return { ...before, alreadyRunning: true, elapsedMs: 0 }
  if (!before.exeExists) {
    throw new Error(`找不到网关可执行文件：${before.exe || '（还没定位到 config.json）'}`)
  }

  const startedAt = Date.now()

  // 进程在、端口不通 = 僵死或端口被别人占着。先清掉，否则 start-wb2api.ps1 里
  // 「Get-Process wb2api 有就算已在跑」会直接退出，这边只能干等 30 秒再报 fetch failed。
  // 刚 stop 完 3 秒内不重复等：进程可能还在退出，再等一轮纯属浪费用户时间。
  let recycledPids = []
  if (before.processRunning && Date.now() - lastStopAt > 3000) {
    const stopped = await gatewayStop()
    recycledPids = stopped.pids && stopped.pids.length ? stopped.pids : before.pids
  } else if (before.processRunning) {
    recycledPids = before.pids || []
  }

  // 脚本自己做 /readyz 自检：同步执行，退出码+输出就是失败原因，不再靠盲等
  const script = before.startScriptExists ? before.startScript.replace(/'/g, "''") : ''
  const cmd = script
    ? `& '${script}'`
    : `Start-Process -WindowStyle Hidden -FilePath '${before.exe.replace(/'/g, "''")}' -WorkingDirectory '${before.dir.replace(/'/g, "''")}'`
  const r = await ps(cmd, START_SCRIPT_TIMEOUT_MS)
  if (!r.ok) {
    const detail = (r.stderr || r.stdout || r.error || '').replace(/\s+/g, ' ').slice(0, 600)
    throw new Error(`启动脚本失败：${detail || '无输出'}${startHintText()}`)
  }

  const deadline = Date.now() + START_TIMEOUT_MS
  let last = before
  while (Date.now() < deadline) {
    await sleep(400)
    last = await gatewayStatus()
    if (last.running) return { ...last, alreadyRunning: false, recycledPids, elapsedMs: Date.now() - startedAt }
  }
  throw new Error(
    `启动后 ${Math.round(START_TIMEOUT_MS / 1000)} 秒内 ${UP_HOST}:${UP_PORT} 仍未就绪` +
      (last.healthError ? `（${last.healthError}）` : '') +
      startHintText(),
  )
}

export async function gatewayStop() {
  const before = await gatewayStatus()
  if (!before.processRunning && !before.running) {
    lastStopAt = Date.now()
    return { ...before, alreadyStopped: true, elapsedMs: 0 }
  }

  const startedAt = Date.now()
  const r = await ps(`Get-Process -Name ${EXE_NAME} -ErrorAction SilentlyContinue | Stop-Process -Force`)
  if (!r.ok) throw new Error(`停止命令失败：${r.stderr || r.error}`)

  const deadline = Date.now() + STOP_TIMEOUT_MS
  let last = before
  while (Date.now() < deadline) {
    await sleep(250)
    last = await gatewayStatus()
    if (!last.processRunning && !last.running) {
      lastStopAt = Date.now()
      return { ...last, alreadyStopped: false, elapsedMs: Date.now() - startedAt }
    }
  }
  throw new Error(
    `停止超时：${EXE_NAME}.exe 仍在运行（pid ${last.pids.join(',') || '?'}）`,
  )
}

export async function gatewayRestart() {
  const startedAt = Date.now()
  const stopped = await gatewayStop()
  const started = await gatewayStart()
  return { ...started, restarted: true, stoppedPids: stopped.pids, elapsedMs: Date.now() - startedAt }
}

/* ────────────────────────── 控制接口（CORS） ────────────────────────── */

/**
 * 只给自己人用：本机回环来源、Electron 的 file://（origin 为 null / file://），
 * 或没有 Origin 头的本机调用。外部网页一律不回 CORS 头，浏览器会挡掉读取。
 */
function originAllowed(origin) {
  if (!origin) return true
  if (origin === 'null' || origin === 'file://') return true
  try {
    const url = new URL(origin)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    return (
      url.hostname === '127.0.0.1' ||
      url.hostname === 'localhost' ||
      url.hostname === '[::1]' ||
      url.hostname === '::1'
    )
  } catch {
    return false
  }
}

function corsHeaders(origin) {
  const headers = {
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '600',
  }
  if (origin) headers['access-control-allow-origin'] = origin
  return headers
}

function sendJson(res, status, payload, origin) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...(origin === null ? {} : corsHeaders(origin)),
  })
  res.end(JSON.stringify(payload))
}

function describeState(s) {
  if (!s) return '(无状态)'
  const pids = Array.isArray(s.pids) ? s.pids.join(',') : ''
  return [
    `running=${s.running}`,
    `pids=${pids || '-'}`,
    `version=${s.version || '-'}`,
    `accounts=${typeof s.accounts === 'number' ? s.accounts : '-'}`,
    s.alreadyRunning || s.alreadyStopped ? 'already' : '',
    Array.isArray(s.recycledPids) && s.recycledPids.length ? `recycled=${s.recycledPids.join(',')}` : '',
  ]
    .filter(Boolean)
    .join(' ')
}

/** 跑一次控制动作：成功/失败都写 control.log，并把真实原因回给页面。 */
async function runControl(route, fn, res, origin) {
  // 互斥：上个动作没结束就立刻回话，别让页面第二下按钮石沉大海
  if (controlBusy) {
    const secs = Math.round((Date.now() - controlBusy.since) / 1000)
    const busyMsg = `${controlBusy.route} 还在执行（已 ${secs} 秒），等它结束再操作`
    controlLog(`${route}: 拒绝（${busyMsg}）`)
    let state = null
    try { state = await gatewayStatus() } catch { state = null }
    sendJson(res, 200, {
      ok: false,
      error: busyMsg,
      state,
      busy: true,
      busyRoute: controlBusy.route,
      busySecs: secs,
    }, origin)
    return
  }

  controlBusy = { route, since: Date.now() }
  const t0 = Date.now()
  try {
    const state = await fn()
    controlLog(`${route}: ok ${describeState(state)} 用时 ${Date.now() - t0}ms`)
    sendJson(res, 200, { ok: true, state }, origin)
  } catch (error) {
    const msg = error && error.message ? error.message : String(error)
    controlLog(`${route}: 失败 ${msg} 用时 ${Date.now() - t0}ms`)
    let state = null
    try { state = await gatewayStatus() } catch { state = null }
    sendJson(res, 200, { ok: false, error: msg, state }, origin)
  } finally {
    controlBusy = null
  }
}

/**
 * 控制接口本体。
 * @param prefix 请求路径上要剥掉的前缀（反代端口是 /__gateway，同源路由是 /__wb2api）
 * @param origin 要给 CORS 的 Origin；null 表示同源路径，不发 CORS 头、也不做 Origin 闸门
 *               （同源路径本身就在 DSH 的鉴权后面，浏览器带的是同一份会话 cookie）
 */
async function handleControl(req, res, prefix, origin) {
  if (origin !== null && !originAllowed(origin)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('forbidden origin')
    return
  }
  if (origin !== null && req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(origin))
    res.end()
    return
  }

  const url = new URL(String(req.url || '/'), 'http://127.0.0.1')
  const route = url.pathname.slice(prefix.length) || '/'

  try {
    if (route === '/status') {
      sendJson(res, 200, { ok: true, state: await gatewayStatus() }, origin)
      return
    }
    if (route === '/start' && req.method === 'POST') {
      await runControl(route, gatewayStart, res, origin)
      return
    }
    if (route === '/stop' && req.method === 'POST') {
      await runControl(route, gatewayStop, res, origin)
      return
    }
    if (route === '/restart' && req.method === 'POST') {
      await runControl(route, gatewayRestart, res, origin)
      return
    }
    sendJson(res, 404, { ok: false, error: `未知接口 ${route}` }, origin)
  } catch (error) {
    controlLog(`control ${route}: 未捕获错误 ${error && error.message ? error.message : String(error)}`)
    sendJson(
      res,
      200,
      { ok: false, error: error && error.message ? error.message : String(error), state: await gatewayStatus().catch(() => null) },
      origin,
    )
  }
}

/* ────────────────────────── 反代 ────────────────────────── */

function upstreamHeaders(req) {
  const headers = Object.assign({}, req.headers)
  headers.host = `${UP_HOST}:${UP_PORT}`
  headers.origin = `http://${UP_HOST}:${UP_PORT}`
  headers.referer = `http://${UP_HOST}:${UP_PORT}/`
  delete headers['accept-encoding']
  if (!headers.authorization) {
    const key = readKey()
    if (key) headers.authorization = `Bearer ${key}`
  }
  return headers
}

function scrub(headers) {
  const out = {}
  for (const [k, v] of Object.entries(headers)) {
    if (k === 'content-security-policy') {
      const csp = String(v)
        .split(';')
        .map((s) => s.trim())
        .filter((s) => s && !/^frame-ancestors\b/i.test(s))
        .join('; ')
      if (csp) out[k] = csp
      continue
    }
    if (k === 'x-frame-options') continue
    if (k === 'location') {
      out[k] = String(v).replace(new RegExp(`:${UP_PORT}\\b`, 'g'), `:${LISTEN_PORT}`)
      continue
    }
    out[k] = v
  }
  return out
}

function proxyHandler(req, res) {
  const up = http.request(
    {
      host: UP_HOST,
      port: UP_PORT,
      method: req.method,
      path: req.url,
      headers: upstreamHeaders(req),
    },
    (r) => {
      res.writeHead(r.statusCode || 502, scrub(r.headers))
      r.pipe(res) // SSE / 下载都是流，直接 pipe，不加缓冲
    },
  )
  up.on('error', (e) => {
    if (res.headersSent) {
      res.destroy()
      return
    }
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(
      JSON.stringify({
        error: `WorkBuddy2API 面板未运行或 ${UP_HOST}:${UP_PORT} 不可达：${(e && e.message) || e}`,
        gatewayDown: true,
      }),
    )
  })
  req.on('error', () => up.destroy())
  req.pipe(up)
}

function handler(req, res) {
  const pathname = String(req.url || '/').split('?')[0]
  if (pathname === CONTROL_PREFIX || pathname.startsWith(CONTROL_PREFIX + '/')) {
    handleControl(req, res, CONTROL_PREFIX, String(req.headers.origin || '')).catch((error) => {
      try {
        sendJson(res, 500, { ok: false, error: error && error.message ? error.message : String(error) })
      } catch {
        /* 头已经发出去了 */
      }
    })
    return
  }
  proxyHandler(req, res)
}

function onUpgrade(req, clientSocket, head) {
  const lines = [`${req.method} ${req.url} HTTP/1.1`]
  const headers = upstreamHeaders(req)
  for (const [k, v] of Object.entries(headers)) {
    if (v === undefined) continue
    lines.push(`${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
  }
  const headBuf = Buffer.from(lines.join('\r\n') + '\r\n\r\n', 'utf8')
  const upstream = net.connect(UP_PORT, UP_HOST, () => {
    upstream.write(headBuf)
    if (head && head.length) upstream.write(head)
    upstream.pipe(clientSocket)
    clientSocket.pipe(upstream)
  })
  const fail = () => {
    try { upstream.destroy() } catch { /* ignore */ }
    try { clientSocket.destroy() } catch { /* ignore */ }
  }
  upstream.on('error', fail)
  clientSocket.on('error', fail)
}

let retryTimer = null
let retryDelayMs = 3000
let stopped = false

/**
 * 起反代端口。EADDRINUSE 时不再一走了之：先复用该端口上已有的服务（多开 DSH 时的正常情况），
 * 30 秒后再试接管——上一个实例退出后本实例能自己补上，不会一直 Failed to fetch。
 */
function startProxyServer() {
  if (stopped || server) return
  const s = http.createServer(handler)
  s.on('upgrade', onUpgrade)
  s.on('error', (e) => {
    if (e && e.code === 'EADDRINUSE') {
      listenError = `反代端口 ${LISTEN_PORT} 已被占用（复用该端口上已有的服务，${Math.round(retryDelayMs / 1000)} 秒后重试接管）`
      console.log(`[dsh-wb2api-panel] ${LISTEN_PORT} 已被占用，复用已有反代；${Math.round(retryDelayMs / 1000)} 秒后重试`)
      controlLog(`proxy: ${LISTEN_PORT} EADDRINUSE，${Math.round(retryDelayMs / 1000)}s 后重试`)
    } else {
      listenError = `反代启动失败：${e && e.message ? e.message : String(e)}`
      console.error('[dsh-wb2api-panel] 反代启动失败:', e && e.message)
      controlLog(`proxy: 启动失败 ${e && e.message ? e.message : e}`)
    }
    try { s.close() } catch { /* 没跑起来，关不掉也无所谓 */ }
    if (server === s) server = null
    scheduleRetry()
  })
  s.listen(LISTEN_PORT, UP_HOST, () => {
    if (stopped) {
      try { s.close() } catch { /* ignore */ }
      return
    }
    listenError = ''
    retryDelayMs = 3000
    server = s
    const key = readKey()
    console.log(
      `[dsh-wb2api-panel] 就绪 http://${UP_HOST}:${LISTEN_PORT} -> ${UP_HOST}:${UP_PORT}` +
        `（自动带密钥：${key ? '是' : '否，未找到 config.json'}；控制接口 ${CONTROL_PREFIX}/*）`,
    )
  })
}

function scheduleRetry() {
  if (stopped || retryTimer) return
  retryTimer = setTimeout(() => {
    retryTimer = null
    startProxyServer()
  }, retryDelayMs)
  if (retryTimer.unref) retryTimer.unref()
  // 指数退避 3s → 6s → 12s → 30s 封顶，上个实例退出后能很快补上
  retryDelayMs = Math.min(retryDelayMs * 2, 30000)
}

/** 测试/收尾用：关掉反代并取消重试。生产路径走 ctx.effect 里的清理。 */
export function closeProxyServer() {
  stopped = true
  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
  if (server) {
    try { server.close() } catch { /* ignore */ }
    server = null
  }
}

export function apply(ctx) {
  if (server) return
  stopped = false
  startProxyServer()

  ctx.effect(() => () => {
    stopped = true
    if (retryTimer) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
    try {
      if (server) {
        server.close()
        server = null
      }
    } catch {
      /* ignore */
    }
  })

  // 同源控制路由：页面里 fetch('/__wb2api/status') 直接落在 DSH 自己的 web 服务器上。
  // 跨端口那条（:7864/__gateway）留着当兜底，但主路径走同源——不受反代端口是否起来、
  // 也不受 CORS/预检的影响，浏览器只会带同一份会话 cookie。
  try {
    ctx.inject(['webServer'], (webCtx) => {
      webCtx.effect(
        () =>
          webCtx.webServer.register({
            kind: 'prefix',
            path: SAME_ORIGIN_PREFIX,
            handler: (req, res) => {
              handleControl(req, res, SAME_ORIGIN_PREFIX, null).catch((error) => {
                console.error('[dsh-wb2api-panel] 同源控制接口失败:', error && error.message)
                try {
                  sendJson(res, 500, { ok: false, error: error && error.message ? error.message : String(error) }, null)
                } catch {
                  /* 头已经发出去了 */
                }
              })
            },
          }),
        'dsh-wb2api-panel: same-origin control route',
      )
      console.log(`[dsh-wb2api-panel] 同源控制接口 ${SAME_ORIGIN_PREFIX}/*`)
    })
  } catch (e) {
    console.error('[dsh-wb2api-panel] 注册同源控制路由失败:', e && e.message)
  }
}
