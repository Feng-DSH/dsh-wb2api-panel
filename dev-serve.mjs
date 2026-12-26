// 临时起反代（不影响 DSH），用于浏览器实测 iframe 里的页面能否正常渲染。
import { apply } from './index.js'

apply({ effect: () => {} })
console.log('serving http://127.0.0.1:7864/panel/#/accounts')
setInterval(() => {}, 1 << 30)
