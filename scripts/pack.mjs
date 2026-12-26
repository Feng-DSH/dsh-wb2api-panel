#!/usr/bin/env node
// dsh-wb2api-panel 打包脚本
//   校验显示元数据与包内容 → pnpm pack 到 ../dist → 解包重建同名 .zip → 核对清单 → 写 SHA256SUMS.txt
//
// 用法：
//   node scripts/pack.mjs
//   $env:WB2API_DIST = 'D:\Agent\API\WorkBuddy2API\dist'; node scripts/pack.mjs   # 自定义输出目录
//
// 为什么不直接 `pnpm pack`：DSH 的插件管理页会读 locale 里的 meta.title / meta.description、
// meta.detail 指向的文档和 icon；漏一个就是默认图标或 README 回退。这里在打包前全部验一遍，
// 打包后再核对 tarball 的真实文件清单，避免 files 漏项或把测试/备份打进发布包。

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const distDir = path.resolve(process.env.WB2API_DIST || path.join(root, '..', 'dist'))

function fail(message) {
  console.error(`pack: ${message}`)
  process.exit(1)
}

const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const packName = manifest.name.replace(/^@/, '').replace('/', '-')
const tgzName = `${packName}-${manifest.version}.tgz`
const zipName = `${packName}-${manifest.version}.zip`
const tgzPath = path.join(distDir, tgzName)
const zipPath = path.join(distDir, zipName)
const sumsPath = path.join(distDir, 'SHA256SUMS.txt')

/* 1 ── 清单与包内容契约 ─────────────────────────────────────────────────── */

const RUNTIME_FILES = [
  'index.js',
  'client.js',
  'cordis.patch.yml',
  'README.md',
  'LICENSE',
  'icon.svg',
]
const DOCS_DIR = 'docs'
const LOCALE_DIR = 'locale'

for (const rel of [...RUNTIME_FILES, `${LOCALE_DIR}/en.json`, `${LOCALE_DIR}/zh.json`, `${DOCS_DIR}/DETAIL.md`, `${DOCS_DIR}/DETAIL.zh.md`, `${DOCS_DIR}/preview.svg`]) {
  if (!fs.existsSync(path.join(root, rel))) fail(`缺少文件 ${rel}`)
}

if (manifest.exports?.['.'] !== './index.js') fail('package.json exports["."] 应为 ./index.js')
if (manifest.exports?.['./client'] !== './client.js') fail('package.json exports["./client"] 应为 ./client.js')
if (manifest.exports?.['./cordis.patch.yml'] !== './cordis.patch.yml') fail('package.json exports["./cordis.patch.yml"] 应为 ./cordis.patch.yml')
if (manifest.exports?.['./package.json'] !== './package.json') fail('package.json exports["./package.json"] 应为 ./package.json')
if (manifest.exports?.['./locale/*.json'] !== './locale/*.json') fail('package.json exports["./locale/*.json"] 应为 ./locale/*.json')
if (manifest.exports?.['./icon'] !== './icon.svg') fail('package.json exports["./icon"] 应为 ./icon.svg')
if (manifest.icon !== './icon.svg') fail('package.json icon 应为 ./icon.svg')
if (manifest.dsh?.bundle?.patch !== './cordis.patch.yml') fail('package.json 缺少 dsh.bundle.patch')
if (manifest.dsh?.client?.platform !== 'web') fail('package.json 缺少 dsh.client.platform = web')
if (!Array.isArray(manifest.dsh?.client?.inject) || manifest.dsh.client.inject.length === 0) fail('package.json 缺少 dsh.client.inject')
if (!manifest.engines?.dsh) fail('package.json 缺少 engines.dsh')
for (const rel of [...RUNTIME_FILES, LOCALE_DIR, DOCS_DIR]) {
  if (!Array.isArray(manifest.files) || !manifest.files.includes(rel)) fail(`package.json files 缺少 ${rel}`)
}

/* 2 ── locale 显示元数据与 detail 文档 ─────────────────────────────────── */

const detailFiles = []
for (const loc of ['en', 'zh']) {
  const rel = `${LOCALE_DIR}/${loc}.json`
  let doc
  try {
    doc = JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'))
  } catch (error) {
    fail(`${rel} 不是合法 JSON：${error.message}`)
  }
  const meta = doc.meta
  if (!meta || typeof meta !== 'object') fail(`${rel} 缺少 meta`)
  for (const key of ['title', 'description']) {
    if (typeof meta[key] !== 'string' || meta[key].trim() === '') fail(`${rel} 的 meta.${key} 必须是非空字符串`)
  }
  if (meta.detail !== undefined) {
    if (typeof meta.detail !== 'string' || !/\.(md|markdown)$/i.test(meta.detail) || meta.detail.startsWith('/') || meta.detail.includes('..') || meta.detail.includes('\\')) {
      fail(`${rel} 的 meta.detail 必须是包内相对 .md 路径：${JSON.stringify(meta.detail)}`)
    }
    const detailAbs = path.resolve(root, meta.detail)
    if (!detailAbs.startsWith(root + path.sep)) fail(`${rel} 的 meta.detail 跑出了包目录`)
    if (!fs.existsSync(detailAbs)) fail(`${rel} 指向的 ${meta.detail} 不存在`)
    detailFiles.push(meta.detail)
    const text = fs.readFileSync(detailAbs, 'utf8')
    const images = [...text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)]
    if (images.length !== 1) fail(`${meta.detail} 必须恰好包含一张特性图片（实际 ${images.length} 张）`)
    const imageAbs = path.resolve(path.dirname(detailAbs), images[0][1])
    if (!imageAbs.startsWith(root + path.sep)) fail(`${meta.detail} 引用的图片跑出了包目录`)
    if (!fs.existsSync(imageAbs)) fail(`${meta.detail} 引用的图片不存在：${images[0][1]}`)
    const bytes = fs.statSync(imageAbs).size
    if (bytes > 5 * 1024 * 1024) fail(`${meta.detail} 引用的图片超过 5 MiB（${bytes}）`)
    const relImage = path.relative(root, imageAbs).split(path.sep).join('/')
    if (!manifest.files.includes(relImage.split('/')[0])) fail(`package.json files 没覆盖特性图片所在目录 ${relImage}`)
  }
}

/* 3 ── icon ─────────────────────────────────────────────────────────────── */

const iconAbs = path.resolve(root, manifest.icon)
if (!iconAbs.startsWith(root + path.sep)) fail('icon 必须位于包内')
const iconBytes = fs.statSync(iconAbs).size
if (iconBytes > 256 * 1024) fail(`icon 超过 256 KiB（${iconBytes} 字节）`)
const iconText = fs.readFileSync(iconAbs, 'utf8')
if (!/^\s*<svg[\s>]/i.test(iconText)) fail('icon 不是 SVG 文件')
if (/<script\b|<style\b|<foreignObject\b|<image\b|<animate\b|<set\b/i.test(iconText)) fail('icon.svg 含不允许的标签（script/style/foreignObject/image/animate）')

/* 4 ── 打包 ─────────────────────────────────────────────────────────────── */

fs.mkdirSync(distDir, { recursive: true })
for (const file of [tgzPath, zipPath, sumsPath]) fs.rmSync(file, { force: true })

const run = (command, args, options = {}) => {
  const result = execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options })
  return result == null ? '' : String(result)
}

// pnpm pack 只认当前目录为输出位置（--pack-destination 在 cmd 里会被当成 JSON 配置解析），
// 所以先在包根目录打出来，再移到 dist。产物名由 pnpm 按 name/version 决定，和 tgzName 一致。
if (process.platform === 'win32') {
  execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'pnpm pack'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
} else {
  execFileSync('pnpm', ['pack'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}
const freshTgz = path.join(root, tgzName)
if (!fs.existsSync(freshTgz)) fail(`pnpm pack 没有产出 ${freshTgz}`)
if (fs.existsSync(tgzPath)) fs.rmSync(tgzPath, { force: true })
try {
  fs.renameSync(freshTgz, tgzPath)
} catch {
  fs.copyFileSync(freshTgz, tgzPath)
  fs.rmSync(freshTgz, { force: true })
}

/* 5 ── tarball 清单核对 ─────────────────────────────────────────────────── */

const listEntries = (archive, flags) =>
  execFileSync('tar', [flags, archive], { encoding: 'utf8' })
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.endsWith('/'))
    .sort()

const expected = [
  'package/package.json',
  ...RUNTIME_FILES.map((rel) => `package/${rel}`),
  'package/locale/en.json',
  'package/locale/zh.json',
  ...new Set(detailFiles),
  'package/docs/preview.svg',
]
  .map((rel) => (rel.startsWith('package/') ? rel : `package/${rel}`))
  .sort()

const tarballEntries = listEntries(tgzPath, '-tzf')
const missing = expected.filter((rel) => !tarballEntries.includes(rel))
const extra = tarballEntries.filter((rel) => !expected.includes(rel))
if (missing.length) fail(`tarball 缺少：${missing.join(', ')}`)
if (extra.length) fail(`tarball 多出：${extra.join(', ')}`)

/* 6 ── 用 tarball 里的真实内容重建 .zip ─────────────────────────────────── */

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'wb2api-pack-'))
try {
  execFileSync('tar', ['-xzf', tgzPath, '-C', stage])
  const packedDir = path.join(stage, 'package')
  if (!fs.existsSync(path.join(packedDir, 'package.json'))) fail('解包后的 package/ 不完整')
  // bsdtar（Windows 10+ / macOS）按扩展名选格式；GNU tar 不支持写 zip，故先探测
  try {
    execFileSync('tar', ['-a', '-cf', zipPath, '-C', stage, 'package'])
  } catch (error) {
    fail(`tar 无法写出 zip（需要 bsdtar）：${error.message}`)
  }
} finally {
  fs.rmSync(stage, { recursive: true, force: true })
}

const zipEntries = listEntries(zipPath, '-tf')
const zipMissing = expected.filter((rel) => !zipEntries.includes(rel))
if (zipMissing.length) fail(`zip 缺少：${zipMissing.join(', ')}`)

/* 7 ── 校验和 ───────────────────────────────────────────────────────────── */

const lines = [tgzPath, zipPath].map((file) => `${sha256(file)}  ${path.basename(file)}`)
fs.writeFileSync(sumsPath, lines.join('\n') + '\n')

const sizeOf = (file) => {
  const bytes = fs.statSync(file).size
  return bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1024 / 1024).toFixed(2)} MiB`
}

console.log(`打包完成  ${manifest.name}@${manifest.version}`)
console.log(`tarball  ${tgzPath}  (${sizeOf(tgzPath)}, ${tarballEntries.length} 个文件)`)
console.log(`zip      ${zipPath}  (${sizeOf(zipPath)}, ${zipEntries.length} 个文件)`)
console.log(`sums     ${sumsPath}`)
for (const line of lines) console.log(`  ${line}`)
