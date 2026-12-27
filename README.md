# dsh-wb2api-panel

把 **WorkBuddy2API 管理面板的账号池页**挂进 DSH 的设置页：`设置 → WorkBuddy2API`。

- 面板原址：`http://127.0.0.1:7862/panel/#/accounts`
- DSH 里看到的地址：设置导航里点「WorkBuddy2API」，内容区是 iframe → `http://127.0.0.1:7864/panel/#/accounts`

## 一键安装（GitHub 发布）

仓库：[Feng-DSH/dsh-wb2api-panel](https://github.com/Feng-DSH/dsh-wb2api-panel) · 发行版 [v0.2.3](https://github.com/Feng-DSH/dsh-wb2api-panel/releases/tag/v0.2.3)

**桌面版（`desktop` profile）**——DSH 桌面端由 Electron 独占管理这个 profile，CLI 会直接拒绝（`error: profile "desktop" is managed exclusively by the Electron application`）。两种装法：

1. 命令行一键安装（自动定位 DSH，用桌面版自带 pnpm 装进 `desktop` profile，缺 `dsh.profile.bundles` 时补上，装完校验版本）：

   ```powershell
   irm https://raw.githubusercontent.com/Feng-DSH/dsh-wb2api-panel/main/install.ps1?v=0.2.3 | iex
   ```

2. DSH 界面：**插件 → 添加插件**，粘贴（必须是带 `.tar.gz` 后缀的归档直链）：

   ```text
   https://github.com/Feng-DSH/dsh-wb2api-panel/archive/refs/tags/v0.2.3.tar.gz
   ```

   界面这个输入框只接受 npm 包名、Git 仓库地址（`https://github.com/<owner>/<repo>` 两段路径）、以 `.tgz`/`.tar.gz` 结尾的直链或本地目录；`https://codeload.github.com/.../tar.gz/refs/tags/v0.2.3` 这种形态会被判为「无法识别这个包名或地址：a URL must point at a git repository or a tarball」。codeload 地址只用于命令行和 `install.ps1`。
   当前 profile 里已经有 `dsh-wb2api-panel`（例如 `link:` 安装）时，界面会提示「该插件已安装。如需升级，请卸载后重新安装」——先在界面卸载再添加；或者直接用上面的 `install.ps1` 一步替换。

**CLI 管理的 profile（`web` 或自建 profile）**：

```powershell
dsh plugin --profile web add "https://codeload.github.com/Feng-DSH/dsh-wb2api-panel/tar.gz/refs/tags/v0.2.3"
```

`dsh` 不在 PATH 时用桌面版自带 CLI（`$app` 换成实际安装目录，默认 `$env:LOCALAPPDATA\Programs\DeepSeek Harness`）：

```powershell
$app = "$env:LOCALAPPDATA\Programs\DeepSeek Harness"
$dsh = "$app\resources\app\dsh\node_modules\@deepseek-ai\dsh\lib\bin.js"
node $dsh plugin --profile web add "https://codeload.github.com/Feng-DSH/dsh-wb2api-panel/tar.gz/refs/tags/v0.2.3"
```

脚本参数：`-Profile <name>`、`-DshHome <dir>`、`-Version <x.y.z>`、`-Spec <本地 tgz 或 URL>`、`-DryRun`；例如 `powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Profile desktop -DryRun`。

装完重启 DSH（新客户端 bundle 只在宿主启动时装配）。命令行用 codeload 的 tag 归档 URL：pnpm 把它标为 gitHosted，重复安装不会再撞 `ERR_PNPM_MISSING_TARBALL_INTEGRITY`；界面用 `archive` 的 `.tar.gz` 直链（桌面包里是 pnpm 11，重复安装同样正常）。

## 按包名安装（npm 发布后）

npm 包名：`dsh-wb2api-panel`（https://www.npmjs.com/package/dsh-wb2api-panel ）。发布到 npm 后，下面三种都是一步：

- DSH 界面 → 插件 → 添加插件 → 输入 `dsh-wb2api-panel`。
- CLI 管理的 profile：

  ```powershell
  dsh plugin --profile web add dsh-wb2api-panel
  ```

- 桌面版 `desktop` profile（CLI 拒绝该 profile，脚本直装）：

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create((irm https://raw.githubusercontent.com/Feng-DSH/dsh-wb2api-panel/main/install.ps1?v=0.2.3))) -Spec dsh-wb2api-panel"
  ```

`install.ps1` 的 `-Spec` 接受 npm 包名、本地 tgz 路径或 URL；装完校验版本（默认 `-Version 0.2.3`）。profile 里已有同名插件时，界面会提示「该插件已安装」，先卸载再添加；`install.ps1` 一步替换。

## 发布到 npm（维护者）

```powershell
cd "D:\Agent\API\WorkBuddy2API\dsh-wb2api-panel"
npm login
npm publish --access public
```

发布前确认 `npm view dsh-wb2api-panel version` 为空（名字还没被占用）；发布后 `npm view dsh-wb2api-panel version` 应回显 `0.2.3`。也可以走 GitHub Actions：在仓库 Settings → Secrets 加 `NPM_TOKEN`（npmjs.com 的 Granular Access Token，Read and write），再手动运行 `.github/workflows/npm-publish.yml`。npm 包内容与 `scripts/pack.mjs` 生成的 12 个文件一致（`files` 白名单）。

## 安装（本地发布包）

0.2.0 起发布包由 `scripts/pack.mjs` 生成在 `../dist/`：

| 文件 | 用途 |
| --- | --- |
| `dsh-wb2api-panel-0.2.3.tgz` | npm/pnpm 包，DSH 插件管理器和 `dsh plugin` 直接安装 |
| `dsh-wb2api-panel-0.2.3.zip` | 同内容目录（带 `package/` 外层），解压后按本地目录安装 |

- 桌面版：**插件 → 添加插件**，选 `.tgz` 文件（或解压 zip 后的 `package` 目录）；也可以 `install.ps1 -Spec "D:\Agent\API\WorkBuddy2API\dist\dsh-wb2api-panel-0.2.3.tgz"`。
- 命令行（CLI 管理的 profile，例如 `web`）：

  ```powershell
  $dsh = "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\app\dsh\node_modules\@deepseek-ai\dsh\lib\bin.js"
  node $dsh plugin --profile web add "D:\Agent\API\WorkBuddy2API\dist\dsh-wb2api-panel-0.2.3.tgz"
  ```

  装完确认 profile 的 `package.json` 里 `dsh.profile.bundles` 含 `dsh-wb2api-panel`（CLI 会自动启用）。新装的客户端 bundle 只在宿主启动时装配，装完重启 DSH。

要求：DSH `>=0.2.3-rc.5 <0.3.0`、Windows、Node `>=22.19`。本机还要有 WorkBuddy2API 面板本体（`wb2api.exe`、`start-wb2api.ps1`、`config.json`）——发布包只含 DSH 插件，不含面板可执行文件、账号数据和密钥。`config.json` 的查找位置：`WB2API_CONFIG` → `D:/Agent/API/WorkBuddy2API` → `D:/wb2api` → `C:/wb2api` → `%USERPROFILE%/wb2api`。

## 打包（维护者）

```powershell
cd "D:\Agent\API\WorkBuddy2API\dsh-wb2api-panel"
node scripts/pack.mjs
```

脚本先校验显示元数据与包内容（`locale/en.json`、`locale/zh.json` 可解析且 `meta.title`/`meta.description` 非空、icon ≤ 256 KiB 且不含脚本、`meta.detail` 文档恰好一张图且存在、`files` 覆盖全部运行时文件），再 `pnpm pack` 到 `../dist/`，用 tarball 解包内容重建同名 `.zip`，逐项核对两份清单并写 `../dist/SHA256SUMS.txt`。输出目录可用 `WB2API_DIST` 覆盖。

## 网关开关（控制卡）

分区顶部是一张控制卡，和「内置插件」页里那种开关同款：

| 控件 | 动作 | 提示 |
| --- | --- | --- |
| 开关（关→开） | `POST /__wb2api/start`（同源）或 `/__gateway/start`（:7864）：跑同目录的 `start-wb2api.ps1` 拉起 `wb2api.exe`。进程在但端口不通会先清掉僵死进程再重起；脚本自己轮询 `/readyz`，宿主最多等 45 秒 | 成功：`网关已开启（v1.15.3 · 3 个账号 · 用时 3.0 秒）`；失败：红色气泡带原因 + `data\runtime-logs\start.result.txt` 的记录 |
| 开关（开→关） | `POST .../stop`：只按进程名 `wb2api` 杀，绝不按端口 pid 盲杀；最多等 20 秒确认端口空了 | 成功：`网关已关闭` |
| 重启 | `POST .../restart`：先停再起，返回新旧 pid 与总耗时 | `网关已重启（用时 2.9 秒）` |
| 刷新 | `GET .../status` | 只更新状态，不弹气泡 |

状态正常时 15 秒刷一次、出错时 4 秒刷一次（面板关掉就停）。网关关着时**不挂 iframe**，
只显示「网关当前是关闭状态」和一键开启。

控制接口有两条通道，先同源后直连：

1. `/__wb2api/*`——宿主注册在 DSH 自己的 webServer 上，页面里是同源请求，不跨端口、不用 CORS、不用预检，也不受反代端口启动时序影响；
2. `127.0.0.1:7864/__gateway/*`——同源路由没注册上时的兜底，接口自带 CORS 且只放行回环来源（其余 403）。

设计上两条硬约束：

1. **停止只按进程名**。Windows 上同一端口可能被两个进程同时监听（`SO_REUSEADDR`），
   `netstat` 报出来的 pid 未必是真正那个；按端口 pid 盲杀有杀错进程的风险，所以只认 `wb2api`。
2. **启停都在宿主侧**。浏览器拿不到进程控制权，所以接口挂在宿主上。

注意：DSH 的 `wb2api` 模型 provider 走的就是这个网关，关掉期间发往它的模型请求会失败。

## 为什么要一层反代

面板自己发的响应头是 `X-Frame-Options: DENY` 和 CSP `frame-ancestors 'none'`，
浏览器会直接拒绝把它放进 iframe。宿主半边（`index.js`）在 `127.0.0.1:7864` 起一个
同机反代指向 `7862`，做四件事：

| 处理 | 原因 |
| --- | --- |
| 删 `X-Frame-Options`，从 CSP 里删 `frame-ancestors` | 否则 iframe 被判非法嵌入 |
| 客户端没带 `Authorization` 时补 `Bearer <api_key>` | api_key 从面板自己的 `config.json` 读，嵌进去就是已登录态，不用再输一次密钥 |
| 删 `accept-encoding` | 免得后面要动响应体时还要解压 |
| `Location` 里的 `:7862` 改写成 `:7864` | 别让 iframe 跳去被 DENY 的那个源 |

api_key 的定位顺序：`WB2API_CONFIG` → `D:/Agent/API/WorkBuddy2API` → `D:/wb2api` → `C:/wb2api`
→ `%USERPROFILE%/wb2api`，在 3 层目录内找 `config.json`，并要求它的 `listen` 端口是 `7862`。
面板升级换目录也不用改代码。读不到就退化成「不补密钥」，此时 iframe 里会显示面板自己的
密钥输入页，输一次即可（存在该源的 `localStorage` 里）。

环境变量（可选）：`WB2API_PORT`（面板端口；代码默认 7863，本机环境变量设为 7862）、`WB2API_PROXY_PORT`（反代端口，默认 7864）、
`WB2API_CONFIG`（直接指定 config.json）。

## 客户端注册要注意的两处

1. `client.js` 末尾必须 `exports.inject = ['slots']`——客户端插件拿到的 ctx 里，未在 inject 声明的服务读一次就报 `service "xxx" is not declared by your plugin`（官方 bundle 都是这么写的，例如 `dsh-client-ui-settings-general`）。
2. `package.json` 的 `dsh.client.inject` 只能列**真实存在的包**（浏览器模块图的排序依赖）。原先照 `dsh-artex-panel` 抄了 `@deepseek-ai/dsh-client-ui-slots`，而这一版 DSH 磁盘上并没有这个包，改成 `@deepseek-ai/dsh-client-ui-settings-general`。

另：宿主半边（反代）可以被 `plugin-manager` 在运行时热挂载，但客户端的 bundle 只在宿主启动时装配，
所以**装完插件要重启一次 DSH**（刷新页面不够）。`restart-later.ps1` 是延迟重启的小工具。

## 安装（desktop profile）

```powershell
# 已在 C:\Users\zhouy\.dsh\profiles\desktop\package.json 里加好：
#   dependencies: "dsh-wb2api-panel": "link:D:/Agent/API/WorkBuddy2API/dsh-wb2api-panel"
#   dsh.profile.bundles: ..., "dsh-wb2api-panel"
cd C:\Users\zhouy\.dsh\profiles\desktop
pnpm install --no-frozen-lockfile
# 重启 DSH（新 bundle 只在启动时装配）
```

## 自测

```powershell
node "D:\Agent\API\WorkBuddy2API\dsh-wb2api-panel\selftest.mjs"      # 反代：帧头剥除 / 自动补密钥
node "D:\Agent\API\WorkBuddy2API\dsh-wb2api-panel\client-test.mjs"   # 客户端：注册项 / 开关 / iframe
node "D:\Agent\API\WorkBuddy2API\dsh-wb2api-panel\control-test.mjs"  # 启停链路（假网关，不碰真网关）
```

改样式时用 `preview-card.mjs` 出真实渲染的预览，别再靠猜：

```powershell
node "D:\Agent\API\WorkBuddy2API\dsh-wb2api-panel\preview-card.mjs" running   # 生成 evidence/card-preview-running.html
node "D:\Agent\API\WorkBuddy2API\dsh-wb2api-panel\preview-card.mjs" stopped   # 停止态
# 用 http 起一个静态服务再截 iframe 才画得出来（file:// 下 iframe 不渲染）
python -m http.server 7995 --directory "D:\Agent\API\WorkBuddy2API\dsh-wb2api-panel\evidence"
chrome --headless=new --window-size=800,300 --screenshot=evidence\card-http-running.png http://127.0.0.1:7995/card-preview-running.html
```

## 故障排查（开启失败 / 连不上）

红气泡长这样：

```
开启失败：宿主接口没响应（页面来源 dsh-app://app）：/__wb2api：启动后 30 秒内连不上 127.0.0.1:7862（fetch failed）
｜ http://127.0.0.1:7864/__gateway: Failed to fetch
```

先跑一条命令看清是哪一段断了：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "D:\Agent\API\WorkBuddy2API\dsh-wb2api-panel\doctor.ps1"
```

| FAIL 的项 | 含义 | 处理 |
| --- | --- | --- |
| 网关 `/readyz` (:7862) | 7862 上没有就绪的 wb2api | 手动跑 `start-wb2api.ps1`，看 `data\runtime-logs\start.result.txt`、`start.err.log` |
| 端口 7862 监听者 | 端口被别的进程占 / 干脆没进程 | 脚本会先杀「本目录那个 wb2api」；被别人占会直接写清是谁 |
| 反代 `/__gateway/status` (:7864) | 反代没起 | 看「端口 7864 监听者」；被占时插件复用该端口并 30 秒后重试接管 |
| DSH 同源 `/__wb2api/status` 404 | 宿主没加载新版 `index.js` | 重启 DSH |

### 已修的九个坑（2026-12-04）

1. `start-wb2api.ps1` 原来「`Get-Process wb2api` 有就 exit 0」：进程僵死（在跑但没监听 7862）时脚本直接退出，控制卡只能干等 30 秒再报 `fetch failed`。现在脚本先探 `/readyz`，不通就只杀本目录那个 exe 再重起，结果写进 `data\runtime-logs\start.result.txt`。
2. 存活判定只认 `/panel/api/overview` 且要 api_key：密钥缺失/写错时服务明明在跑也被判「已停止」，开关点不动。现在先 `GET /readyz`（不要密钥）判活，overview 只用来补版本与账号数，`/status` 里多出 `ready` / `accountInfoAvailable` / `keyError`。
3. 反代 `EADDRINUSE` 时直接放弃（`server = null`）：多开 DSH 或上个实例残留时，直连通道永远 `Failed to fetch`。现在复用已有服务并指数退避重试接管（3s→6s→12s→30s），`/status` 里带 `proxyError`，`control.log` 里留记录。
4. 失败现场查不到：插件的 `console.log` 在 Electron 里没有控制台。现在每次 `/start` `/stop` `/restart` 的结果与失败原因都写 `data\runtime-logs\control.log`。
5. `doctor.ps1` 的 DSH 端口原来写死 65081，而宿主每次启动端口都变（50774 → 65081 → …）。现在从 `DeepSeek*` 进程占的监听端口里自动找哪个响应 `/__wb2api/status`。
6. **点「关闭」再点「开启」后整张卡片变灰、按钮全点不动**：`act()` 里的 `fetch` 没有超时，一次请求不返回就把 `busy` 永久置真，而所有按钮都是 `disabled: working` —— 于是开关点关闭也没反应。现在：请求 120 秒必超时；忙的时候点开关 = 取消等待并立刻刷新状态；忙的时候每 1.5 秒自动 poll 一次，卡片不会停在旧数据。
7. **并发控制动作会互相踩**：旧代码同时跑两个 `/start` 时，一个在起进程、另一个又去 stop，中间没有互斥。现在 `runControl` 加了互斥锁，第二个动作 300ms 内就返回 `{ok:false, busy:true, error:"/start 还在执行（已 N 秒）"}`；`stop` 结束后 3 秒内的 `start` 不会再白等一轮进程退出。

改动文件：`D:\Agent\API\WorkBuddy2API\WorkBuddy2API Panel\wb2api-panel-v1.15.3-windows-amd64\start-wb2api.ps1`（已备份 `.bak-*`）、
本目录 `index.js`（宿主，改完要重启 DSH）、新增 `doctor.ps1` / `stale-test.mjs`。

### 绕开 DSH 的开关：面板目录里的 `wb2api.bat`

DSH 打不开（或插件同源路由还没注册上）时，直接用这一套，不依赖宿主：

| 文件（都在 `wb2api-panel-v1.15.3-windows-amd64\`） | 作用 |
| --- | --- |
| `wb2api.bat` | 双击出菜单：开启 / 关闭 / 重启 / 状态；也支持参数式 `wb2api.bat on\|off\|restart\|status` |
| `start-wb2api.ps1` | 幂等启动：已就绪直接返回；进程僵死先清再起；轮询 `/readyz` 才退出 0 |
| `stop-wb2api.ps1` | 只停本目录那个 `wb2api.exe`（按路径匹配），等端口释放；`-DryRun` 只列不动手 |
| `status-wb2api.ps1` | 只读：就绪、账号健康、pid、版本、DSH 反代是否在、面板地址 |

```bat
cd /d "D:\Agent\API\WorkBuddy2API\WorkBuddy2API Panel\wb2api-panel-v1.15.3-windows-amd64"
wb2api.bat status
wb2api.bat on
wb2api.bat restart
```

`data\runtime-logs\` 现在有四份能直接看的记录：

| 文件 | 内容 |
| --- | --- |
| `start.result.txt` | 每次启停最后一行的结果（`started` / `already-ready` / `stopped` / `fail` + 原因） |
| `start.out.log` / `start.err.log` | wb2api 自己的控制台输出（启动失败、绑定端口报错都在这里） |
| `control.log` | 插件侧每次 `/start` `/stop` `/restart` 的结果、pid、耗时、失败原因 |

### 还有一个坑：`restart-dsh.ps1` 其实杀不掉旧宿主

宿主进程名是 **16 字符、含空格的** `DeepSeek H…`，而旧版 `restart-dsh.ps1` 里写的是
`Get-Process -Name "DeepSeek"` —— 精确名匹配一个也拿不到，于是「关闭」步骤被跳过、直接又 `Start-Process` 起一个。现在统一用 `D:\Agent\API\restart-dsh.ps1`（已按模糊匹配重写）。
两个宿主并存时，后起的那个反代会 `EADDRINUSE`（复用前一个实例的 7864），页面走哪个端口全看运气。
要可靠重启，用模糊匹配：

```powershell
Get-Process | Where-Object { $_.ProcessName -like 'DeepSeek*' } | Stop-Process -Force
```

8. **重启已经完成，界面还挂着「正在重启…已等 32 秒」**：前端原来只在 `/restart` 的 HTTP 响应回来时才清 `busy`，而后端其实 0.6 秒就把进程换好了。现在动作是否完成**不看请求回没回**，改看后端真实状态：`/status` 里 `busyRoute` 为空 + 目标状态达成（`restart` 还要求 pid 变过），1.2 秒一轮判定，达成即解锁并提示。顺带把轮询改成 `silent`，「刷新」按钮不会再常年显示「刷新中…」。
9. **control.log 一条都没写**：宿主进程里写面板目录偶发失败会被静默吞掉。现在双路径——面板目录写不进去就退到 `~\.dsh\logs\wb2api-panel.log`，并把失败原因放在 `/status` 的 `logError` 字段里。
## 换成整屏面板

设置弹窗只有 800×500，账号表格挤。想要整屏，把 `client.js` 里 `apply()` 的 `settings.section`
注册换成侧栏面板（照 `dsh-artex-panel` 的写法）：

```js
slots.inject('sidebar.panellist', () => slots.register(
  { name: 'sidebar.panellist', id: 'wb2api', order: 32, label: () => '账号池' }, Icon))
slots.inject('main', () => slots.register({ name: 'main', key: 'wb2api' }, AccountsPanel))
```

## 卸载

```powershell
cd C:\Users\zhouy\.dsh\profiles\desktop
pnpm remove dsh-wb2api-panel      # 再删 package.json 里 dsh.profile.bundles 的 "dsh-wb2api-panel"
# 重启 DSH
```
