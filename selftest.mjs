// 反代自测：不启动 DSH，直接 apply 一遍看反代是否可用、帧头是否被剥、密钥是否自动补。
// 用独立端口（默认 7879），不跟正在跑的 DSH 抢 7864。
process.env.WB2API_PROXY_PORT = process.env.WB2API_PROXY_PORT || '7879'
const PORT = Number(process.env.WB2API_PROXY_PORT)

const mod = await import('./index.js')
mod.apply({ effect: () => { /* 保持常驻 */ } })

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
await wait(400)

const base = `http://127.0.0.1:${PORT}`

async function probe(label, path, headers = {}) {
  const res = await fetch(base + path, { headers })
  const text = await res.text()
  console.log(`--- ${label} ${path}  status=${res.status} len=${text.length}`)
  for (const k of ['content-security-policy', 'x-frame-options', 'content-type']) {
    const v = res.headers.get(k)
    if (v) console.log(`    ${k}: ${v.slice(0, 160)}`)
  }
  console.log('    body[:120]:', JSON.stringify(text.slice(0, 120)))
  return res
}

await probe('HTML', '/panel/')
await probe('API 无客户端密钥', '/panel/api/overview')
await probe('API 带错误密钥（客户端优先）', '/panel/api/overview', { authorization: 'Bearer wrong' })

mod.closeProxyServer()
// 给 server.close() 与 undici 连接池一点时间收尾，免得 exit 时撞 libuv 断言
await wait(300)
process.exit(0)
