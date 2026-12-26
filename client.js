// dsh-wb2api-panel — 客户端半边
//
// 在「设置」的左侧导航里加一项「WorkBuddy2API」：
//   · 顶上是一张控制卡：运行状态 + 开关 + 重启，动作结果用底部气泡提示；
//   · 下面是面板本体（iframe 指向宿主反代 127.0.0.1:7864 → 面板 7863 的账号池页）。
// 网关没开时不挂 iframe，只显示「已关闭 + 开启」。
//
// 控制接口走两条通道，先同源后直连：
//   1) 同源 `/__wb2api/*`——宿主把路由挂在 DSH 自己的 webServer 上，浏览器不跨端口、
//      不需要 CORS、不需要预检，也不会因为反代端口还没起来而 Failed to fetch；
//   2) 直连 `127.0.0.1:7864/__gateway/*`——同源路由没注册上（老宿主）时的兜底。
// 密钥、进程、启动脚本全在宿主侧，网页侧不碰。

window.__ModuleLoader__.load({
  id: 'dsh-wb2api-panel',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement

    // 宿主半边（index.js）监听的端口；改端口时两边一起改
    const BASE = 'http://127.0.0.1:7864'
    const PANEL_URL = `${BASE}/panel/#/accounts`
    const SAME_ORIGIN = '/__wb2api'
    const DIRECT = `${BASE}/__gateway`
    const POLL_OK_MS = 15000
    const POLL_RETRY_MS = 4000

    /* ────────────────────────── 样式 ────────────────────────── */

    const CSS = `
.wb-root{display:flex;flex-direction:column;gap:12px;width:100%;height:100%;min-height:420px;min-width:0;
  font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary)}

/* 控制卡：一整张浅卡片，信息一行、路径一行 */
.wb-card{flex:none;display:flex;flex-direction:column;gap:6px;padding:12px 14px 11px;
  border:.5px solid var(--dsw-alias-border-l3);border-radius:14px;background:var(--dsw-alias-bg-layer-2)}
.wb-row{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:nowrap}
.wb-title{flex:none;font-size:14px;font-weight:600;letter-spacing:.1px;white-space:nowrap}
.wb-pill{display:inline-flex;align-items:center;gap:5px;height:20px;padding:0 8px;border-radius:999px;font-size:12px;
  font-weight:500;line-height:18px;white-space:nowrap;flex:none;border:.5px solid transparent}
.wb-pill[data-tone="on"]{color:#15803d;background:rgba(34,197,94,.12);border-color:rgba(34,197,94,.32)}
.wb-pill[data-tone="warn"]{color:#b45309;background:rgba(245,158,11,.12);border-color:rgba(245,158,11,.32)}
.wb-pill[data-tone="off"]{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-3,rgba(0,0,0,.05));
  border-color:var(--dsw-alias-border-l3)}
.wb-pill[data-tone="bad"]{color:#c93b3b;background:rgba(224,85,85,.12);border-color:rgba(224,85,85,.32)}
.wb-dot{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none;opacity:.9}
.wb-pill[data-tone="on"] .wb-dot{background:#22c55e}
.wb-meta{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  color:var(--dsw-alias-label-tertiary);font-size:12px}
.wb-spacer{flex:1}

/* 开关：关是中性灰，开是绿色（和网关面板的绿灯一致） */
.wb-switch{position:relative;flex:none;box-sizing:border-box;width:40px;height:22px;padding:0;border-radius:999px;
  cursor:pointer;border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-3,#d8dadd);
  transition:background .18s ease,border-color .18s ease}
.wb-switch[data-on="1"]{background:#22c55e;border-color:#22c55e}
.wb-switch:disabled{opacity:.5;cursor:default}
.wb-switch::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;
  box-shadow:0 1px 2px rgba(0,0,0,.28);transition:transform .18s ease}
.wb-switch[data-on="1"]::after{transform:translateX(18px)}

.wb-btn{box-sizing:border-box;height:28px;padding:0 12px;border-radius:8px;font:inherit;font-size:12px;flex:none;
  color:var(--dsw-alias-label-primary);background:transparent;border:.5px solid var(--dsw-alias-border-l3);
  cursor:pointer;white-space:nowrap;transition:background .12s ease}
.wb-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.wb-btn:disabled{opacity:.42;cursor:default}
.wb-btn[data-primary="1"]{background:var(--dsw-alias-button-primary-fill);border-color:transparent;
  color:var(--dsw-alias-label-primary-foreground);font-weight:500}
.wb-btn[data-primary="1"]:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}
.wb-icon{box-sizing:border-box;flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;
  border-radius:8px;border:.5px solid var(--dsw-alias-border-l3);color:var(--dsw-alias-label-secondary);text-decoration:none;
  cursor:pointer;font-size:13px;line-height:1;transition:background .12s ease,color .12s ease}
.wb-icon:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.wb-path{color:var(--dsw-alias-label-tertiary);font-size:11.5px;line-height:16px;overflow:hidden;text-overflow:ellipsis;
  white-space:nowrap}

.wb-frame{flex:1;width:100%;min-height:0;border:0;display:block;border-radius:12px;background:transparent}
.wb-empty{flex:1;min-height:220px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;
  border:.5px dashed var(--dsw-alias-border-l3);border-radius:12px;color:var(--dsw-alias-label-tertiary);font-size:13px}
.wb-err{flex:none;border:.5px solid rgba(224,85,85,.45);border-radius:12px;padding:8px 12px;color:#c93b3b;
  background:rgba(224,85,85,.07);font-size:12px;overflow-wrap:anywhere}

/* 底部气泡：圆角胶囊 + 细边 + 轻阴影 */
.wb-toasts{position:fixed;left:50%;bottom:32px;transform:translateX(-50%);z-index:2000;display:flex;flex-direction:column;
  align-items:center;gap:8px;pointer-events:none}
.wb-toast{pointer-events:auto;display:flex;align-items:center;gap:8px;max-width:min(560px,80vw);padding:9px 15px;
  border-radius:999px;background:var(--dsw-alias-bg-layer-1,#fff);border:.5px solid var(--dsw-alias-border-l3);
  box-shadow:0 10px 28px rgba(0,0,0,.16);font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary)}
.wb-toast[data-tone="error"]{color:#c93b3b;border-color:rgba(224,85,85,.4)}
.wb-toast .wb-dot{background:#22c55e}
.wb-toast[data-tone="error"] .wb-dot{background:#e05555}
`

    function ensureStyle() {
      if (typeof document === 'undefined') return
      if (document.getElementById('dsh-wb2api-panel-style')) return
      const el = document.createElement('style')
      el.id = 'dsh-wb2api-panel-style'
      el.textContent = CSS
      document.head.appendChild(el)
    }

    /* ────────────────────────── 小工具 ────────────────────────── */

    function fmtUptime(sec) {
      if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return ''
      if (sec < 60) return `${Math.round(sec)} 秒`
      const min = Math.floor(sec / 60)
      if (min < 60) return `${min} 分钟`
      const hour = Math.floor(min / 60)
      if (hour < 24) return min % 60 ? `${hour} 小时 ${min % 60} 分` : `${hour} 小时`
      const day = Math.floor(hour / 24)
      return `${day} 天 ${hour % 24} 小时`
    }

    function fmtSeconds(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
      return ms < 1000 ? `${Math.round(ms)} 毫秒` : `${(ms / 1000).toFixed(1)} 秒`
    }

    const unreachable = (errors) => {
      const detail = errors.length ? errors.join(' ｜ ') : '未知错误'
      const origin = typeof location !== 'undefined' ? location.origin : '?'
      return `宿主接口没响应（页面来源 ${origin}）：${detail}`
    }

    /**
     * 调宿主控制接口：先试同源，再试直连反代端口；两条都挂时把各自原因拼起来，方便定位。
     * @returns {Promise<{state: object, channel: 'same-origin'|'direct'}>}
     */
    async function request(path, method = 'GET') {
      const errors = []
      // 请求必须有上限：卡住不回的那一次会把整个卡片锁死（按钮全 disabled），
      // 这正是「点关闭再点开启后，面板变灰、再按关闭没反应」的原因。
      const timeoutSignal = () =>
        typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(120000)
          : undefined
      for (const base of [SAME_ORIGIN, DIRECT]) {
        try {
          const res = await fetch(base + path, {
            method,
            cache: 'no-store',
            credentials: 'same-origin',
            signal: timeoutSignal(),
          })
          if (res.status === 404 && base === SAME_ORIGIN) {
            errors.push(`${base}: 同源控制路由不存在`)
            continue
          }
          const text = await res.text()
          let body = null
          try {
            body = text ? JSON.parse(text) : null
          } catch {
            throw new Error(`返回了非 JSON（HTTP ${res.status}）：${text.slice(0, 120)}`)
          }
          if (!body) throw new Error(`空响应（HTTP ${res.status}）`)
          if (body.ok === false) throw new Error(body.error || `HTTP ${res.status}`)
          return { state: body.state ?? body, channel: base === SAME_ORIGIN ? 'same-origin' : 'direct' }
        } catch (error) {
          errors.push(`${base}: ${error && error.message ? error.message : String(error)}`)
        }
      }
      throw new Error(unreachable(errors))
    }

    /* ────────────────────────── 气泡提示 ────────────────────────── */

    function ToastStack(props) {
      const { items, onDismiss } = props
      if (typeof document === 'undefined' || !items.length) return null
      return ReactDOM.createPortal(
        h(
          'div',
          { className: 'wb-toasts' },
          items.map((item) =>
            h(
              'div',
              {
                key: item.id,
                className: 'wb-toast',
                'data-tone': item.tone,
                role: 'status',
                onClick: () => onDismiss(item.id),
              },
              h('span', { className: 'wb-dot' }),
              h('span', null, item.text),
            ),
          ),
        ),
        document.body,
      )
    }

    let toastSeq = 0

    /* ────────────────────────── 控制卡 ────────────────────────── */

    function StatusPill(props) {
      return h(
        'span',
        { className: 'wb-pill', 'data-tone': props.tone },
        h('span', { className: 'wb-dot' }),
        props.label,
      )
    }

    function Section() {
      const [state, setState] = React.useState({ phase: 'loading', data: null, error: '', channel: '' })
      const [busy, setBusy] = React.useState('')
      const [busySince, setBusySince] = React.useState(0)
      const [toasts, setToasts] = React.useState([])
      const [frameKey, setFrameKey] = React.useState(0)
      const [, tick] = React.useState(0)

      // 忙的时候每秒重算一次「已等几秒」，并把状态刷新接上：后端动作结束能马上反映出来
      React.useEffect(() => {
        if (!busy) return undefined
        const t = setInterval(() => tick((n) => n + 1), 1000)
        return () => clearInterval(t)
      }, [busy])

      React.useEffect(() => {
        ensureStyle()
      }, [])

      const pushToast = React.useCallback((tone, text) => {
        const id = ++toastSeq
        setToasts((prev) => [...prev, { id, tone, text }].slice(-3))
        setTimeout(
          () => {
            setToasts((prev) => prev.filter((t) => t.id !== id))
          },
          tone === 'error' ? 6000 : 3200,
        )
      }, [])

      const dismiss = React.useCallback((id) => {
        setToasts((prev) => prev.filter((t) => t.id !== id))
      }, [])

      const load = React.useCallback(async (opts) => {
        // silent：轮询用，不动 phase —— 否则「刷新」按钮会一直显示「刷新中…」
        const silent = !!(opts && opts.silent)
        if (!silent) setState((prev) => ({ ...prev, phase: prev.data ? 'refreshing' : 'loading' }))
        try {
          const { state: next, channel } = await request('/status')
          setState({ phase: 'ready', data: next, error: '', channel })
          return next
        } catch (error) {
          const msg = error && error.message ? error.message : String(error)
          setState((prev) => ({ phase: 'error', data: null, error: msg, channel: prev.channel }))
          return null
        }
      }, [])

      // 轮询：正常 15 秒一次；出错时 4 秒一次，宿主刚起来也能很快自己接上
      React.useEffect(() => {
        let cancelled = false
        let timer = null
        const poll = async () => {
          const next = await load({ silent: true })
          if (cancelled) return
          timer = setTimeout(poll, next ? POLL_OK_MS : POLL_RETRY_MS)
        }
        void poll()
        return () => {
          cancelled = true
          if (timer) clearTimeout(timer)
        }
      }, [load])

      // 动作是否完成，不看「请求回没回」，看后端真实状态：
      //   · 后端 busyRoute 已经空了（没有动作在执行）
      //   · 且目标状态达成（restart 还要求 pid 变过，避免把 restart 前的 running 当成完成）
      // 这样即使某次请求一直 pending，界面也会在 1~2 秒内自动解锁，不会挂「正在重启…」。
      const dataRef = React.useRef(null)
      const baselinePids = React.useRef([])
      React.useEffect(() => {
        dataRef.current = state.data
      }, [state.data])

      React.useEffect(() => {
        if (!busy) return undefined
        let stopped = false
        const check = async () => {
          const next = await load({ silent: true })
          if (stopped || !next) return
          if (next.busyRoute) return // 后端还在跑，继续等
          const baseline = baselinePids.current || []
          const now = Array.isArray(next.pids) ? next.pids : []
          const pidChanged = baseline.length === 0 || now.some((p) => !baseline.includes(p))
          const done =
            busy === 'stop'
              ? !next.running && !next.processRunning
              : busy === 'restart'
                ? next.running && pidChanged
                : next.running
          if (!done) return
          setBusy('')
          setBusySince(0)
          setFrameKey((n) => n + 1)
          pushToast(
            'success',
            busy === 'stop' ? '网关已关闭' : busy === 'restart' ? '网关已重启' : '网关已开启',
          )
        }
        const timer = setInterval(() => {
          void check()
        }, 1200)
        return () => {
          stopped = true
          clearInterval(timer)
        }
      }, [busy, load, pushToast])

      const act = React.useCallback(
        async (kind, path, okText) => {
          // 记下动作前的 pid：restart 用它判断「是不是真的换了进程」
          const cur = dataRef.current
          baselinePids.current = cur && Array.isArray(cur.pids) ? cur.pids.slice() : []
          setBusy(kind)
          setBusySince(Date.now())
          try {
            const { state: next, channel } = await request(path, 'POST')
            setState({ phase: 'ready', data: next, error: '', channel })
            setFrameKey((n) => n + 1)
            const detail = []
            if (kind !== 'stop') {
              if (next.version) detail.push('v' + next.version)
              if (typeof next.accounts === 'number') detail.push(`${next.accounts} 个账号`)
            }
            if (next.elapsedMs) detail.push(`用时 ${fmtSeconds(next.elapsedMs)}`)
            const prefix = next.alreadyRunning || next.alreadyStopped ? '本来就是这样：' : ''
            pushToast('success', `${prefix}${okText}${detail.length ? '（' + detail.join(' · ') + '）' : ''}`)
          } catch (error) {
            const msg = error && error.message ? error.message : String(error)
            const verb = kind === 'stop' ? '关闭' : kind === 'restart' ? '重启' : '开启'
            pushToast('error', `${verb}失败：${msg}`)
            void load()
          } finally {
            setBusy('')
            setBusySince(0)
          }
        },
        [load, pushToast],
      )

      // 忙的时候点开关 = 取消等待（后端动作照常跑完，这里只是把界面解锁）
      const cancelWait = React.useCallback(() => {
        setBusy('')
        setBusySince(0)
        pushToast('success', '已取消等待；后端动作可能还在跑，状态会自动刷新')
        void load()
      }, [load, pushToast])

      const data = state.data
      const running = !!(data && data.running)
      const working = !!busy

      const metaBits = []
      if (data) {
        if (data.version) metaBits.push('v' + data.version)
        if (running && typeof data.uptimeSec === 'number') metaBits.push('已运行 ' + fmtUptime(data.uptimeSec))
        if (running && typeof data.accounts === 'number') metaBits.push(`${data.accounts} 个账号`)
        if (running && data.pids && data.pids.length) metaBits.push('pid ' + data.pids.join('/'))
        if (!running && data.processRunning) metaBits.push('进程在但面板没响应')
      }

      const pill = data
        ? running
          ? { tone: 'on', label: '运行中' }
          : data.processRunning
            ? { tone: 'warn', label: '无响应' }
            : { tone: 'off', label: '已停止' }
        : state.phase === 'error'
          ? { tone: 'bad', label: '宿主未就绪' }
          : { tone: 'off', label: '读取中…' }

      const card = h(
        'div',
        { className: 'wb-card' },
        h(
          'div',
          { className: 'wb-row' },
          h('span', { className: 'wb-title' }, 'WorkBuddy2API'),
          h(StatusPill, pill),
          h('span', { className: 'wb-meta' }, metaBits.join(' · ')),
          h('span', { className: 'wb-spacer' }),
          h('button', {
            type: 'button',
            className: 'wb-switch',
            role: 'switch',
            'aria-checked': running ? 'true' : 'false',
            'aria-label': working ? '取消等待' : running ? '关闭 WorkBuddy2API 网关' : '开启 WorkBuddy2API 网关',
            title: working
              ? '取消等待（不中断后端动作）'
              : running
                ? '关闭网关（7863 停止服务）'
                : '开启网关（启动 wb2api.exe）',
            'data-on': running ? '1' : '0',
            disabled: state.phase === 'loading' && !data,
            onClick: () => {
              if (working) {
                cancelWait()
                return
              }
              if (running) void act('stop', '/stop', '网关已关闭')
              else void act('start', '/start', '网关已开启')
            },
          }),
          h(
            'button',
            {
              type: 'button',
              className: 'wb-btn',
              disabled: working || !data,
              title: '先停再起（会短暂中断正在跑的模型请求）',
              onClick: () => void act('restart', '/restart', '网关已重启'),
            },
            busy === 'restart' ? '重启中…' : '重启',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'wb-btn',
              disabled: state.phase === 'loading' && !data,
              onClick: () => void load(),
            },
            state.phase === 'refreshing' ? '刷新中…' : '刷新',
          ),
          running
            ? h(
                'a',
                {
                  className: 'wb-icon',
                  href: PANEL_URL,
                  target: '_blank',
                  rel: 'noreferrer',
                  title: '在独立窗口打开（空间更大）',
                  'aria-label': '在独立窗口打开',
                },
                '↗',
              )
            : null,
        ),
        busy
          ? h(
              'div',
              { className: 'wb-path' },
              `${busy === 'stop' ? '正在停止' : busy === 'restart' ? '正在重启' : '正在启动'}…` +
                (busySince ? `已等 ${Math.max(0, Math.round((Date.now() - busySince) / 1000))} 秒` : '') +
                (data && data.busyRoute && data.busyRoute !== busy
                  ? ` · 后端还在跑 ${data.busyRoute}（${data.busySecs || 0}s）`
                  : '') +
                '（点开关可取消等待）',
            )
          : data && data.busyRoute
            ? h('div', { className: 'wb-path' }, `后端仍在执行 ${data.busyRoute}（已 ${data.busySecs || 0} 秒）`)
            : null,
      )

      const body = []
      if (state.phase === 'error' && state.error) {
        body.push(h('div', { className: 'wb-err' }, state.error + ' —— 会自动重试；一直这样就把 DSH 重启一次。'))
      }

      if (running) {
        const src = frameKey === 0 ? PANEL_URL : `${BASE}/panel/?_r=${frameKey}#/accounts`
        body.push(
          h('iframe', {
            key: frameKey,
            className: 'wb-frame',
            src,
            title: 'WorkBuddy2API 账号池',
            allow: 'clipboard-read; clipboard-write',
          }),
        )
      } else {
        body.push(
          h(
            'div',
            { className: 'wb-empty' },
            h(
              'div',
              null,
              state.phase === 'error'
                ? '宿主接口还没接上，正在自动重试…'
                : data
                  ? '网关当前是关闭状态（7863 无服务）'
                  : '正在读取网关状态…',
            ),
            data
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'wb-btn',
                    'data-primary': '1',
                    disabled: working,
                    onClick: () => void act('start', '/start', '网关已开启'),
                  },
                  busy === 'start' ? '启动中…' : '开启网关',
                )
              : null,
            data && data.exeExists === false
              ? h('div', { className: 'wb-path' }, '没找到 wb2api.exe：' + (data.exe || '（未定位到 config.json）'))
              : null,
          ),
        )
      }

      return h('div', { className: 'wb-root' }, card, ...body, h(ToastStack, { items: toasts, onDismiss: dismiss }))
    }

    /* ────────────────────────── 注册 ────────────────────────── */

    let registered = false

    function apply(ctx) {
      if (registered) return
      registered = true
      const slots = ctx.slots
      if (!slots || typeof slots.register !== 'function') {
        throw new Error('[dsh-wb2api-panel] slots 服务不可用（inject 声明没生效？）')
      }
      ensureStyle()
      // 设置页导航：order: 50 排在最后（插件市场 id=market order=40 之后）
      slots.inject('settings.section', () =>
        slots.register(
          {
            name: 'settings.section',
            id: 'wb2api-accounts',
            order: 50,
            label: () => 'WorkBuddy2API',
          },
          Section,
        ),
      )
      console.log('[dsh-wb2api-panel] 已注册设置页「WorkBuddy2API」')
    }

    exports.apply = apply
    // 守卫的 ctx 只放行声明过的服务；slots 是 UI 座位，必须显式声明
    exports.inject = ['slots']
    exports.name = 'dsh-wb2api-panel'
    exports.Section = Section
    exports.CSS = CSS
    return module.exports
  },
})
