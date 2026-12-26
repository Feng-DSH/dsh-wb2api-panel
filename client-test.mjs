// 客户端半边冒烟测试：不启动 DSH，用假的 __ModuleLoader__ / slots / react / react-dom 把
// client.js 跑一遍，断言：
//   ① exports.inject 声明了 slots（客户端 ctx 只放行声明过的服务）
//   ② 向 settings.section 注册 WorkBuddy2API（order 50，排在插件市场之后）
//   ③ 组件树里有网关开关（role=switch）、「重启」按钮，初始态在读取状态
// 真实的 fetch / useEffect 不在桩里跑，交互链路由 control-test.mjs（宿主侧）覆盖。

import fs from 'node:fs'

const React = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() }),
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
  useRef: (init) => ({ current: init }),
}

const ReactDOM = { createPortal: (node) => node }

const src = fs.readFileSync(new URL('./client.js', import.meta.url), 'utf8')

let spec
const windowStub = { __ModuleLoader__: { load: (s) => { spec = s } } }
const fakeRequire = (name) => {
  if (name === 'react') return React
  if (name === 'react-dom') return ReactDOM
  throw new Error('unexpected require: ' + name)
}
new Function('window', 'require', src)(windowStub, fakeRequire)

if (!spec || spec.id !== 'dsh-wb2api-panel') throw new Error('模块没有通过 __ModuleLoader__ 注册')
const mod = spec.factory(fakeRequire)
if (typeof mod.apply !== 'function') throw new Error('缺 apply')
if (!Array.isArray(mod.inject) || !mod.inject.includes('slots')) {
  throw new Error('exports.inject 没声明 slots：' + JSON.stringify(mod.inject))
}

const registrations = []
const slots = {
  inject: (name, fn) => fn(),
  register: (opts, component) => {
    registrations.push({ opts, component })
    return () => {}
  },
}
mod.apply({ slots })

const reg = registrations.find((r) => r.opts?.name === 'settings.section')
if (!reg) throw new Error('没有注册 settings.section，实际：' + JSON.stringify(registrations.map((r) => r.opts)))

const label = typeof reg.opts.label === 'function' ? reg.opts.label() : reg.opts.label
const tree = reg.component({})

function walk(node, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) { node.forEach((n) => walk(n, out)); return out }
  if (node.type) out.push(node)
  if (node.children) walk(node.children, out)
  return out
}

function textOf(node) {
  if (typeof node === 'string') return node
  if (!node || typeof node !== 'object') return ''
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.children || [])
}

const nodes = walk(tree)
const sw = nodes.find((n) => n.props && n.props.role === 'switch')
const buttons = nodes.filter((n) => n.type === 'button')
const buttonText = buttons.map((b) => textOf(b.children))
const allText = textOf(tree)

console.log('inject:', JSON.stringify(mod.inject))
console.log('注册项:', JSON.stringify({ id: reg.opts.id, order: reg.opts.order, label }))
console.log('按钮:', JSON.stringify(buttonText))
console.log('文本片段:', allText.slice(0, 160))

if (label !== 'WorkBuddy2API') throw new Error('导航文案不对: ' + label)
if (reg.opts.order !== 50) throw new Error('order 应为 50（排在插件市场 40 之后）: ' + reg.opts.order)
if (!sw) throw new Error('没有找到 role=switch 的网关开关')
if (!buttonText.some((t) => t.includes('重启'))) throw new Error('没有「重启」按钮')
if (!allText.includes('读取')) throw new Error('初始状态应显示读取中')
console.log('OK')
