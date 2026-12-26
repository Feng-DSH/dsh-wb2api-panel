// 把控制卡真实渲染出来看一眼：用真实的 client.js（假 react / react-dom / window），
// 把组件树序列化成 HTML，套上 client.js 里的 CSS 和 DSH 的浅色 token，输出 evidence/card-preview.html。
// 之后用 headless Chrome 截图核对观感（不看这个文件就只能靠猜样式）。

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'evidence')

/** 场景：running / stopped / error —— 命令行第一个参数选。 */
const scene = process.argv[2] || 'running'

let queueCursor = 0
const React = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() }),
  useState: () => {
    const queue = sceneQueue()
    const value = queue[queueCursor++] ?? ''
    return [value, () => {}]
  },
  useEffect: () => {},
  useCallback: (fn) => fn,
  useRef: (init) => ({ current: init }),
}
const ReactDOM = { createPortal: (node) => node }

const runningState = {
  phase: 'ready',
  channel: 'same-origin',
  error: '',
  data: {
    running: true,
    processRunning: true,
    pids: [12544],
    version: '1.15.3',
    uptimeSec: 18720,
    accounts: 3,
    healthError: '',
    dir: 'D:\\Agent\\API\\WorkBuddy2API\\WorkBuddy2API Panel\\wb2api-panel-v1.15.3-windows-amd64',
    exeExists: true,
    configPath: 'D:\\Agent\\API\\WorkBuddy2API\\WorkBuddy2API Panel\\wb2api-panel-v1.15.3-windows-amd64\\config.json',
  },
}
const stoppedState = {
  phase: 'ready',
  channel: 'same-origin',
  error: '',
  data: { running: false, processRunning: false, pids: [], version: '', accounts: null, dir: runningState.data.dir, exeExists: true },
}
const errorState = {
  phase: 'error',
  channel: '',
  error: '宿主接口没响应（页面来源 http://127.0.0.1:56993）：/__wb2api: 同源控制路由不存在 ｜ http://127.0.0.1:7864/__gateway: Failed to fetch',
  data: null,
}

function sceneQueue() {
  if (scene === 'stopped') return [stoppedState, '', [], 0]
  if (scene === 'error') return [errorState, '', [], 0]
  return [runningState, '', [], 0]
}

const src = fs.readFileSync(new URL('./client.js', import.meta.url), 'utf8')
let spec
const windowStub = { __ModuleLoader__: { load: (s) => { spec = s } } }
new Function('window', 'require', src)(windowStub, (name) => {
  if (name === 'react') return React
  if (name === 'react-dom') return ReactDOM
  throw new Error('unexpected require: ' + name)
})

const mod = spec.factory((name) => {
  if (name === 'react') return React
  if (name === 'react-dom') return ReactDOM
  throw new Error('unexpected require: ' + name)
})

const tree = mod.Section({})

const VOID = new Set(['iframe', 'br', 'img', 'input', 'hr'])
const SKIP_PROPS = new Set(['key', 'children', 'onClick', 'onDone', 'allow', 'role'])
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function styleAttr(style) {
  if (!style || typeof style !== 'object') return ''
  const body = Object.entries(style)
    .map(([k, v]) => `${k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}:${v}`)
    .join(';')
  return body ? ` style="${esc(body)}"` : ''
}

function serializer(node) {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return esc(node)
  if (Array.isArray(node)) return node.map(serializer).join('')
  const { type, props = {}, children = [] } = node
  if (typeof type === 'function') {
    // 组件：直接调用（StatusPill / ToastStack 这类无状态组件）
    return serializer(type({ ...props, children }))
  }
  const attrs = []
  for (const [k, v] of Object.entries(props)) {
    if (SKIP_PROPS.has(k) || typeof v === 'function') continue
    if (k === 'style') { attrs.push(styleAttr(v).trim()); continue }
    if (k === 'className') { attrs.push(`class="${esc(v)}"`); continue }
    if (v === false || v === null || v === undefined) continue
    if (v === true) { attrs.push(k); continue }
    attrs.push(`${k}="${esc(v)}"`)
  }
  const attrText = attrs.filter(Boolean).map((a) => (a.startsWith('style=') ? a : ' ' + a)).join('')
  const open = `<${type}${attrText}>`
  if (VOID.has(type)) return open
  return `${open}${serializer(children)}</${type}>`
}

const TOKENS = `
:root{
  --dsw-alias-label-primary:#1b1c1e; --dsw-alias-label-secondary:#5f6368; --dsw-alias-label-tertiary:#8e9094;
  --dsw-alias-label-primary-foreground:#fff; --dsw-alias-border-l3:rgba(0,0,0,.12);
  --dsw-alias-bg-layer-1:#fff; --dsw-alias-bg-layer-2:#fbfbfc; --dsw-alias-bg-layer-3:#e9ebee;
  --dsw-alias-interactive-bg-hover:rgba(0,0,0,.05);
  --dsw-alias-button-primary-fill:#1b1c1e; --dsw-alias-button-primary-hover:#333538;
  --dsw-radius-md:8px; --dsw-radius-xl:12px;
}
html,body{margin:0;background:#fff;font-family:-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.preview{box-sizing:border-box;width:100%;padding:16px 20px}
`

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>wb2api card preview (${scene})</title>
<style>${TOKENS}${mod.CSS}</style></head>
<body><div class="preview">${serializer(tree)}</div></body></html>`

fs.mkdirSync(OUT_DIR, { recursive: true })
const file = path.join(OUT_DIR, `card-preview-${scene}.html`)
fs.writeFileSync(file, html)
console.log('written:', file, html.length, 'bytes')
