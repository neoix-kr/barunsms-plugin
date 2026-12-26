#!/usr/bin/env node
// 바른문자 AI 연결 도구. 컴퓨터에 있는 AI 도구를 찾아 원격 MCP 서버 「barunsms」를 붙이거나 뗍니다.
// 지키는 것: API 키를 화면과 오류에 찍지 않고, 우리 서버에 아무 요청도 보내지 않으며, 남의 설정은 건드리지 않습니다.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { StringDecoder } from 'node:string_decoder'

export const NAME = 'barunsms'
export const DEFAULT_URL = 'https://barunsms.com/api/v1/mcp'
export const PLACEHOLDER = '<내 API 키>'
const SAY = '도구를 새로 열고 「바른문자 잔액이랑 쓸 수 있는 발신번호 알려 줘」라고 말해 보세요. 잔액이 나오면 연결된 것입니다.'
const IP_NOTE = '허용 IP에 없다고 나오면, 함께 나온 IP를 홈페이지의 「API 연동」에서 키의 「허용 IP」에 추가해 주세요.'

/** 사용자에게 그대로 보여 줄 수 있는 말만 담는 오류. 키가 섞이지 않게 직접 쓴 글만 넣습니다. */
export class Notice extends Error {
  constructor(message, manual) {
    super(message)
    this.manual = manual
  }
}

// ───────── 주소와 키 ─────────

/** 시험용 주소 바꾸기는 이 컴퓨터 안(127.0.0.1, localhost)만 받습니다. */
export function serverUrl(env) {
  const raw = env.BARUNSMS_MCP_URL
  if (!raw) return DEFAULT_URL
  let u
  try { u = new URL(raw) } catch { u = null }
  if (!u || !['http:', 'https:'].includes(u.protocol) || !['127.0.0.1', 'localhost'].includes(u.hostname) || u.username || u.password) {
    throw new Notice('BARUNSMS_MCP_URL에는 127.0.0.1 이나 localhost 주소만 넣을 수 있습니다.')
  }
  return u.href
}

/** 서버가 받는 키의 모양만 받습니다. 빈칸, 줄바꿈, 따옴표와 다른 서비스의 키는 여기서 모두 걸립니다. */
export function checkKey(key) {
  if (!key) throw new Notice('API 키가 비어 있습니다.')
  if (!/^bmk_(live|test)_[A-Za-z0-9]+$/.test(key)) {
    throw new Notice('이 키로는 연결할 수 없습니다. bmk_live_로 시작하는 API 키를 빈칸이나 줄바꿈 없이 넣어 주세요.')
  }
  return key
}

/** sudo 로 돌리면 설정 파일의 주인이 root 로 바뀌어, 도구가 자기 설정을 읽지 못하게 됩니다. */
export function refuseSudo(env, uid = process.getuid?.()) {
  if (uid === 0 && env.SUDO_UID && env.SUDO_UID !== '0') {
    throw new Notice('sudo를 빼고 다시 실행해 주세요. sudo로 실행하면 AI 도구가 설정 파일을 읽지 못할 수 있습니다.')
  }
}

// ───────── 위치 찾기 ─────────

export function locations({ env, platform, home }) {
  const p = platform === 'win32' ? path.win32 : path.posix
  const h = (...a) => p.join(home, ...a)
  const xdg = env.XDG_CONFIG_HOME || h('.config')
  const codeUser =
    platform === 'darwin' ? h('Library', 'Application Support', 'Code', 'User')
    : platform === 'win32' ? p.join(env.APPDATA || h('AppData', 'Roaming'), 'Code', 'User')
    : p.join(xdg, 'Code', 'User')
  const codexHome = env.CODEX_HOME || h('.codex')
  const geminiDir = p.join(env.GEMINI_CLI_HOME || home, '.gemini')
  const copilotHome = env.COPILOT_HOME || h('.copilot')
  const opencodeDir = p.join(xdg, 'opencode')
  return {
    claudeDir: env.CLAUDE_CONFIG_DIR || h('.claude'),
    claudeState: env.CLAUDE_CONFIG_DIR ? p.join(env.CLAUDE_CONFIG_DIR, '.claude.json') : h('.claude.json'),
    claudeSettings: p.join(env.CLAUDE_CONFIG_DIR || h('.claude'), 'settings.json'),
    codexHome,
    codex: p.join(codexHome, 'config.toml'),
    gemini: p.join(geminiDir, 'settings.json'),
    codeUser,
    vscode: p.join(codeUser, 'mcp.json'),
    copilotHome,
    copilot: p.join(copilotHome, 'mcp-config.json'),
    cursorDir: h('.cursor'),
    cursor: h('.cursor', 'mcp.json'),
    windsurfDir: h('.codeium', 'windsurf'),
    windsurf: h('.codeium', 'windsurf', 'mcp_config.json'),
    antigravityDir: h('.gemini', 'antigravity'),
    antigravity: h('.gemini', 'config', 'mcp_config.json'),
    kiroDir: h('.kiro'),
    kiro: h('.kiro', 'settings', 'mcp.json'),
    opencodeDir,
    opencode: p.join(opencodeDir, 'opencode.json'),
    opencodeJsonc: p.join(opencodeDir, 'opencode.jsonc'),
  }
}

export function which(cmd, env, platform) {
  const win = platform === 'win32'
  const p = win ? path.win32 : path.posix
  const dirs = (env.PATH || env.Path || '').split(win ? ';' : ':').filter(Boolean)
  const exts = win ? (env.PATHEXT || '.EXE;.CMD;.BAT').split(';').filter(Boolean) : ['']
  for (const dir of dirs) {
    for (const ext of exts) {
      const file = p.join(dir, cmd + ext.toLowerCase())
      try {
        if (!fs.statSync(file).isFile()) continue
        if (!win) fs.accessSync(file, fs.constants.X_OK)
        return file
      } catch { /* 다음 자리 */ }
    }
  }
  return null
}

/** 윈도우의 .cmd 파일은 cmd.exe 를 거쳐야 실행됩니다. 키는 checkKey 를 지난 값이라 따옴표로 감싸면 안전합니다. */
export function spawnSpec(platform, file, args, env = {}) {
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(file)) {
    const line = [file, ...args].map((a) => `"${a}"`).join(' ')
    return { file: env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], options: { windowsVerbatimArguments: true } }
  }
  return { file, args, options: {} }
}

/** 다른 프로그램을 돌립니다. 그 프로그램의 출력에는 키가 섞일 수 있어 화면에 옮기지 않습니다. */
function run(ctx, file, args) {
  const s = spawnSpec(ctx.platform, file, args, ctx.env)
  const env = { ...ctx.env }
  delete env.BARUNSMS_API_KEY
  const r = spawnSync(s.file, s.args, { env, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'], ...s.options })
  return { ok: r.status === 0, out: r.stdout || '' }
}

// ───────── 파일 쓰기 ─────────

function realTarget(file) {
  let st
  try { st = fs.lstatSync(file) } catch (e) {
    if (e.code === 'ENOENT') return file
    throw e
  }
  if (!st.isSymbolicLink()) return file
  try { return fs.realpathSync(file) } catch {
    // 가리키는 파일이 아직 없는 링크
    return path.resolve(path.dirname(file), fs.readlinkSync(file))
  }
}

function readText(file) {
  let bytes
  try { bytes = fs.readFileSync(file) } catch (e) {
    if (e.code === 'ENOENT') return null
    throw new Notice('설정 파일을 읽지 못했습니다. 파일 권한을 확인해 주세요.')
  }
  // 다른 방식으로 저장된 파일을 고쳐 쓰면 한글이 깨집니다.
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) } catch {
    throw new Notice('설정 파일이 UTF-8로 저장되어 있지 않아 그대로 두었습니다.')
  }
}

/** 임시 파일에 다 쓴 뒤 이름을 바꿔 넣습니다. */
function writeAtomic(target, text, mode) {
  const tmp = `${target}.barunsms-tmp-${process.pid}`
  try {
    const fd = fs.openSync(tmp, 'wx', mode)
    try {
      fs.writeFileSync(fd, text)
      fs.fchmodSync(fd, mode)
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(tmp, target)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

/** 고치기 전 사본을 남기고 새 글을 넣습니다. 사본에는 키를 남기지 않습니다. */
function saveConfig(file, oldText, newText) {
  const target = realTarget(file)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  let mode = 0o600
  if (oldText !== null) {
    // 이미 있던 파일은 주인 읽기와 쓰기 안에서만 둡니다. 넓히지 않습니다.
    mode = (fs.statSync(target).mode & 0o600) || 0o600
    writeAtomic(`${file}.barunsms-backup`, maskKeys(oldText), 0o600)
  }
  writeAtomic(target, newText, mode)
}

export const maskKeys = (text) => text.replace(/bmk_[a-z]+_[A-Za-z0-9]+/g, PLACEHOLDER)

// ───────── JSON: 우리 항목의 글자만 바꿉니다 ─────────

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const skipSpace = (t, i) => { while (/[ \t\r\n]/.test(t[i] || '')) i++; return i }

function stringEnd(t, i) {
  for (i++; t[i] !== '"'; i++) if (t[i] === '\\') i++
  return i + 1
}

function valueEnd(t, i) {
  if (t[i] === '"') return stringEnd(t, i)
  if (t[i] !== '{' && t[i] !== '[') {
    while (i < t.length && !/[,}\] \t\r\n]/.test(t[i])) i++
    return i
  }
  let depth = 0
  for (; ; i++) {
    if (t[i] === '"') i = stringEnd(t, i) - 1
    else if (t[i] === '{' || t[i] === '[') depth++
    else if ((t[i] === '}' || t[i] === ']') && --depth === 0) return i + 1
  }
}

/** 바른 JSON 글에서 객체 하나의 칸들이 어디부터 어디까지인지 찾습니다. */
function members(t, open) {
  const list = []
  let i = skipSpace(t, open + 1)
  while (t[i] !== '}') {
    const keyStart = i
    const keyEnd = stringEnd(t, i)
    const start = skipSpace(t, skipSpace(t, keyEnd) + 1)
    const end = valueEnd(t, start)
    list.push({ key: JSON.parse(t.slice(keyStart, keyEnd)), keyStart, start, end })
    i = skipSpace(t, end)
    if (t[i] === ',') i = skipSpace(t, i + 1)
  }
  return { list, close: i }
}

function parseJson(text) {
  const bom = text.startsWith('\ufeff') ? '\ufeff' : ''
  const body = text.slice(bom.length)
  if (!body.trim()) return { bom, body: '{}', data: {} }
  let data
  try { data = JSON.parse(body) } catch { throw new Notice('설정 파일을 읽지 못해 그대로 두었습니다(주석이 있거나 형식이 깨진 파일입니다).') }
  if (!isObject(data)) throw new Notice('설정 파일의 모양이 달라 그대로 두었습니다.')
  return { bom, body, data }
}

function lineIndent(t, i) {
  const start = t.lastIndexOf('\n', i - 1) + 1
  return /^[ \t]*/.exec(t.slice(start))[0]
}

/** keys 자리의 값을 value 로 놓습니다. 바뀔 것이 없으면 같은 글을 돌려줍니다. */
export function jsonSet(text, keys, value) {
  const { bom, body: t, data } = parseJson(text)
  let cur = data
  for (const k of keys) cur = isObject(cur) ? cur[k] : undefined
  if (JSON.stringify(cur) === JSON.stringify(value)) return text

  const eol = t.includes('\r\n') ? '\r\n' : '\n'
  const unit = /^([ \t]+)\S/m.exec(t)?.[1] || '  '
  const render = (v, indent) => JSON.stringify(v, null, unit).split('\n').join(eol + indent)
  let open = skipSpace(t, 0)
  for (let n = 0; n < keys.length; n++) {
    const { list, close } = members(t, open)
    const found = list.filter((m) => m.key === keys[n]).pop()
    const rest = () => keys.slice(n + 1).reduceRight((v, k) => ({ [k]: v }), value)
    if (found) {
      if (n === keys.length - 1) {
        return bom + t.slice(0, found.start) + render(value, lineIndent(t, found.keyStart)) + t.slice(found.end)
      }
      if (t[found.start] !== '{') throw new Notice('설정 파일의 모양이 달라 그대로 두었습니다.')
      open = found.start
      continue
    }
    const outer = lineIndent(t, open)
    const last = list[list.length - 1]
    const oneLine = last && !t.slice(open, close).includes('\n')
    const indent = last && !oneLine ? lineIndent(t, last.keyStart) : outer + unit
    const member = `${JSON.stringify(keys[n])}: ${render(rest(), indent)}`
    if (!last) return bom + t.slice(0, open + 1) + eol + indent + member + eol + outer + t.slice(close) + (text.trim() ? '' : eol)
    const sep = oneLine ? ', ' : ',' + eol + indent
    return bom + t.slice(0, last.end) + sep + member + t.slice(last.end)
  }
  return text
}

/** keys 자리의 칸을 지웁니다. 없으면 같은 글을 돌려줍니다. */
export function jsonRemove(text, keys) {
  const { bom, body: t } = parseJson(text)
  let open = skipSpace(t, 0)
  for (let n = 0; n < keys.length; n++) {
    const { list, close } = members(t, open)
    const at = list.map((m) => m.key).lastIndexOf(keys[n])
    if (at < 0) return text
    const m = list[at]
    if (n < keys.length - 1) {
      if (t[m.start] !== '{') return text
      open = m.start
      continue
    }
    const next = list[at + 1]
    const prev = list[at - 1]
    const out = next ? t.slice(0, m.keyStart) + t.slice(next.keyStart)
      : prev ? t.slice(0, prev.end) + t.slice(m.end)
      : t.slice(0, open + 1) + t.slice(close)
    // 같은 이름이 두 번 적힌 파일이면 남은 것도 지웁니다.
    return jsonRemove(bom + out, keys)
  }
  return text
}

// ───────── 코덱스 config.toml: 우리 표만 바꿉니다 ─────────

const TOML_STOP = 'config.toml 의 모양이 달라 그대로 두었습니다.'

/** 'a."b".c' 를 ['a','b','c'] 로 나눕니다. */
function tomlKey(s) {
  const parts = []
  const re = /\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([A-Za-z0-9_-]+))\s*(\.|$)/y
  let m
  while ((m = re.exec(s))) {
    parts.push(m[1] ?? m[2] ?? m[3])
    if (!m[4]) return parts
  }
  return null
}

/** 여러 줄 글과 배열 속을 건너뛰며, 문장이 새로 시작하는 줄만 골라냅니다. */
function tomlStatements(text) {
  const out = []
  let quote = null
  let depth = 0
  let offset = 0
  for (const line of text.split(/(?<=\n)/)) {
    const top = !quote && depth === 0
    out.push({ line, offset, top })
    offset += line.length
    for (let i = 0; i < line.length; i++) {
      const c = line[i]
      if (quote) {
        if (c === '\\' && quote[0] === '"') i++
        else if (line.startsWith(quote, i)) {
          i += quote.length - 1
          // """ 뒤에 붙은 따옴표는 글의 일부입니다.
          if (quote.length === 3) while (line[i + 1] === quote[0]) i++
          quote = null
        }
      } else if (c === '#') break
      else if (c === '"' || c === "'") {
        quote = line.startsWith(c.repeat(3), i) ? c.repeat(3) : c
        i += quote.length - 1
      } else if (c === '[' || c === '{') depth++
      else if (c === ']' || c === '}') depth--
    }
    if (quote?.length === 1) throw new Notice(TOML_STOP)
  }
  if (quote || depth !== 0) throw new Notice(TOML_STOP)
  return out
}

/** 우리 표(아래 표 포함)가 차지한 글자 범위를 돌려줍니다. */
function tomlOurSpans(text) {
  const spans = []
  let table = []
  let ours = null
  const isOurs = (k) => k[0] === 'mcp_servers' && k[1] === NAME
  for (const s of tomlStatements(text)) {
    const body = s.line.trim()
    if (!s.top || !body || body.startsWith('#')) continue
    const header = /^(\[\[?)(.*?)\]\]?\s*(#.*)?$/.exec(body)
    if (header) {
      const key = tomlKey(header[2])
      if (!key) throw new Notice(TOML_STOP)
      table = key
      if (isOurs(key)) {
        if (header[1] === '[[') throw new Notice(TOML_STOP)
        if (!ours) spans.push((ours = { start: s.offset, end: 0 }))
        ours.end = s.offset + s.line.length
      } else ours = null
      continue
    }
    const eq = /^((?:"(?:[^"\\]|\\.)*"|'[^']*'|[^="'])+)=/.exec(body)
    const key = eq && tomlKey(eq[1])
    if (ours) {
      ours.end = s.offset + s.line.length
    } else if (key) {
      const full = [...table, ...key]
      // 점으로 잇거나 { } 로 적은 설정은 표를 덧붙이면 파일이 깨지므로 손대지 않습니다.
      if (isOurs(full) || (full.length === 1 && full[0] === 'mcp_servers')) throw new Notice(TOML_STOP)
    }
  }
  // 여러 줄에 걸친 값의 뒷줄까지 범위에 넣습니다.
  const rows = tomlStatements(text)
  for (const span of spans) {
    for (const r of rows) if (!r.top && r.offset === span.end) span.end += r.line.length
  }
  return spans
}

export function codexBlock(url, key, eol = '\n') {
  return [`[mcp_servers.${NAME}]`, `url = ${JSON.stringify(url)}`, `http_headers = { "Authorization" = ${JSON.stringify('Bearer ' + key)} }`, ''].join(eol)
}

export function tomlSet(text, url, key) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const block = codexBlock(url, key, eol)
  const spans = tomlOurSpans(text)
  if (!spans.length) {
    if (!text) return block
    return text + (text.endsWith('\n') ? '' : eol) + eol + block
  }
  let out = text
  for (let i = spans.length - 1; i >= 0; i--) {
    const { start, end } = spans[i]
    out = out.slice(0, start) + (i === 0 ? block : '') + out.slice(end)
  }
  return out
}

export function tomlRemove(text) {
  let out = text
  for (const { start, end } of tomlOurSpans(text).reverse()) {
    let head = out.slice(0, start)
    const tail = out.slice(end)
    // 붙일 때 앞에 넣은 빈 줄도 거둡니다.
    if (/\n\r?\n$/.test(head) && /^(\r?\n|$)/.test(tail)) head = head.replace(/\r?\n$/, '')
    out = head + tail
  }
  return out
}

// ───────── 도구 아홉 가지 ─────────

/** 설정 파일을 읽어 change 로 바꾼 뒤, 달라졌을 때만 저장합니다. 못 고치면 직접 넣을 내용(manual)을 오류에 붙입니다. */
function editFile(file, change, manual) {
  try {
    const old = readText(realTarget(file))
    const next = change(old ?? '')
    if (next === (old ?? '')) return false
    saveConfig(file, old, next)
    return true
  } catch (e) {
    e.manual = manual
    throw e
  }
}

/** JSON 설정 파일 한 곳. keys 는 우리 항목의 자리, stale 은 다른 판에서 쓰던 자리입니다. */
function jsonTarget(file, keys, entry, stale = []) {
  const drop = (t, list) => list.reduce((s, k) => jsonRemove(s, k), t)
  const manual = (value) => {
    const whole = keys.reduceRight((v, k) => ({ [k]: v }), value)
    return `${file}\n${JSON.stringify(whole, null, 2)}`
  }
  return {
    add: (ctx) => editFile(file, (t) => jsonSet(drop(t, stale), keys, entry(ctx.url, ctx.key)), manual(entry(ctx.url, PLACEHOLDER))),
    remove: () => editFile(file, (t) => drop(t, [keys, ...stale]), `${file} 에서 「${NAME}」 항목을 지워 주세요.`),
  }
}

const auth = (key) => ({ Authorization: `Bearer ${key}` })
const byUrl = (field, extra = {}) => (url, key) => ({ ...extra, [field]: url, headers: auth(key) })

const CLAUDE_PLUGIN = `${NAME}@${NAME}`

function claudeHas(ctx) {
  const text = readText(ctx.loc.claudeState)
  if (text === null) return false
  try { return Boolean(JSON.parse(text).mcpServers?.[NAME]) } catch { return null }
}

/** 클로드 코드는 직접 넣은 서버를 플러그인보다 먼저 씁니다. 둘 다 두면 플러그인에 넣은 키가 쓰이지 않습니다. */
function claudePlugin(ctx) {
  try { return Boolean(JSON.parse(readText(ctx.loc.claudeSettings)).enabledPlugins[CLAUDE_PLUGIN]) } catch { return false }
}

const claude = {
  add(ctx) {
    const had = claudeHas(ctx)
    if (had === false && claudePlugin(ctx)) {
      return `플러그인으로 이미 설치되어 있습니다. 키를 넣거나 바꾸려면 클로드 코드에 「/plugin configure ${CLAUDE_PLUGIN}」를 입력해 주세요.`
    }
    const manual = `claude mcp add --transport http --scope user ${NAME} ${ctx.url} --header "Authorization: Bearer ${PLACEHOLDER}"`
    const cmd = ctx.found.command
    if (!cmd) throw new Notice('「claude」 명령을 찾지 못했습니다.', manual)
    if (had !== false) run(ctx, cmd, ['mcp', 'remove', '--scope', 'user', NAME])
    const r = run(ctx, cmd, ['mcp', 'add', '--transport', 'http', '--scope', 'user', NAME, ctx.url, '--header', `Authorization: Bearer ${ctx.key}`])
    if (!r.ok) throw new Notice('「claude mcp add」 명령이 실패했습니다.' + (had ? ' 전에 있던 연결은 지워졌습니다.' : ''), manual)
    return true
  },
  remove(ctx) {
    if (claudeHas(ctx) === false) {
      return claudePlugin(ctx) && `플러그인으로 설치되어 있습니다. 지우려면 터미널에서 「claude plugin uninstall ${CLAUDE_PLUGIN}」를 실행해 주세요.`
    }
    const manual = `claude mcp remove --scope user ${NAME}`
    if (!ctx.found.command) throw new Notice('「claude」 명령을 찾지 못했습니다.', manual)
    if (!run(ctx, ctx.found.command, ['mcp', 'remove', '--scope', 'user', NAME]).ok) throw new Notice('「claude mcp remove」 명령이 실패했습니다.', manual)
    return true
  },
}

const codex = {
  add(ctx) {
    const { codex: file } = ctx.loc
    return editFile(file, (t) => tomlSet(t, ctx.url, ctx.key), `${file}\n${codexBlock(ctx.url, PLACEHOLDER).trimEnd()}`)
  },
  remove(ctx) {
    const { codex: file } = ctx.loc
    return editFile(file, tomlRemove, `${file} 에서 「[mcp_servers.${NAME}]」 부분을 지워 주세요.`)
  },
}

/** 여러 곳에 적는 도구는 한 곳이 막혀도 나머지를 마칩니다. */
function several(targets) {
  const each = (action, ctx) => {
    let changed = false
    let failed = null
    for (const t of targets) {
      try { changed = t[action](ctx) || changed } catch (e) { failed ||= e }
    }
    if (failed) throw failed
    return changed
  }
  return { add: (ctx) => each('add', ctx), remove: (ctx) => each('remove', ctx) }
}

function opencodeVersion(ctx) {
  if (!ctx.found.command) return 1
  const m = /(\d+)\.\d+/.exec(run(ctx, ctx.found.command, ['--version']).out)
  return m ? Number(m[1]) : 1
}

// 편집기는 명령이 아니라 설정 폴더와 앱으로 찾습니다. 커서를 깔면 「code」 명령도 생기는 것처럼, 명령만으로는 어느 편집기인지 알 수 없습니다.
export const TOOLS = [
  { id: 'claude', label: '클로드 코드', commands: ['claude'], paths: (l) => [l.claudeDir], apps: [], make: () => claude },
  { id: 'codex', label: '코덱스', commands: ['codex'], paths: (l) => [l.codexHome], apps: ['Codex.app'], make: () => codex },
  {
    // ~/.gemini 폴더는 안티그래비티도 만들기 때문에 설정 파일이 있는지를 봅니다.
    id: 'gemini', label: '제미나이 CLI', commands: ['gemini'], paths: (l) => [l.gemini], apps: [],
    make: (ctx) => jsonTarget(ctx.loc.gemini, ['mcpServers', NAME], byUrl('httpUrl')),
  },
  {
    id: 'vscode', label: 'VS Code·코파일럿', commands: [], paths: (l) => [l.codeUser, l.copilotHome], apps: ['Visual Studio Code.app'],
    make: (ctx) => {
      const targets = []
      if (fs.existsSync(ctx.loc.codeUser) || ctx.hasApp('Visual Studio Code.app')) {
        targets.push(jsonTarget(ctx.loc.vscode, ['servers', NAME], byUrl('url', { type: 'http' })))
      }
      if (fs.existsSync(ctx.loc.copilotHome)) {
        targets.push(jsonTarget(ctx.loc.copilot, ['mcpServers', NAME], (url, key) => ({ type: 'http', url, headers: auth(key), tools: ['*'] })))
      }
      return several(targets)
    },
  },
  {
    id: 'cursor', label: '커서', commands: [], paths: (l) => [l.cursorDir], apps: ['Cursor.app'],
    make: (ctx) => jsonTarget(ctx.loc.cursor, ['mcpServers', NAME], byUrl('url')),
  },
  {
    id: 'windsurf', label: '윈드서프', commands: [], paths: (l) => [l.windsurfDir], apps: ['Windsurf.app'],
    make: (ctx) => jsonTarget(ctx.loc.windsurf, ['mcpServers', NAME], byUrl('serverUrl')),
  },
  {
    id: 'antigravity', label: '안티그래비티', commands: ['agy'], paths: (l) => [l.antigravityDir, l.antigravity], apps: ['Antigravity.app'],
    make: (ctx) => jsonTarget(ctx.loc.antigravity, ['mcpServers', NAME], byUrl('serverUrl')),
  },
  {
    id: 'kiro', label: '키로', commands: ['kiro-cli'], paths: (l) => [l.kiroDir], apps: ['Kiro.app'],
    make: (ctx) => jsonTarget(ctx.loc.kiro, ['mcpServers', NAME], byUrl('url')),
  },
  {
    id: 'opencode', label: '오픈코드', commands: ['opencode'], paths: (l) => [l.opencodeDir], apps: [],
    make: (ctx) => {
      const { opencode, opencodeJsonc } = ctx.loc
      // .jsonc 만 있는 컴퓨터에 새 파일을 하나 더 만들지 않습니다.
      const file = !fs.existsSync(opencode) && fs.existsSync(opencodeJsonc) ? opencodeJsonc : opencode
      const entry = (url, key) => ({ type: 'remote', url, oauth: false, headers: auth(key) })
      const v2 = ['mcp', 'servers', NAME]
      const v1 = ['mcp', NAME]
      const keys = opencodeVersion(ctx) >= 2 ? v2 : v1
      return jsonTarget(file, keys, entry, [keys === v2 ? v1 : v2])
    },
  },
]

export function detect(base) {
  return TOOLS.flatMap((tool) => {
    const command = tool.commands.map((c) => which(c, base.env, base.platform)).find(Boolean) || null
    const present = command || tool.paths(base.loc).some((f) => fs.existsSync(f)) || tool.apps.some(base.hasApp)
    return present ? [{ tool, command }] : []
  })
}

// ───────── 화면 ─────────

const color = (code) => (s) => (process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[${code}m${s}\x1b[0m` : s)
const bold = color(1)
const green = color(32)
const yellow = color(33)
const say = (s = '') => process.stdout.write(s + '\n')

/** 한 줄을 받습니다. hidden 이면 친 글자를 화면에 내지 않습니다. */
function ask(question, hidden) {
  const input = process.stdin
  return new Promise((resolve, reject) => {
    const decoder = new StringDecoder('utf8')
    let value = ''
    const finish = (err) => {
      input.off('data', onData)
      input.setRawMode(false)
      input.pause()
      process.stdout.write('\n')
      if (err) reject(err)
      else resolve(value)
    }
    const onData = (chunk) => {
      // 붙여넣기 표시와 화살표 같은 제어 신호는 버립니다.
      const text = decoder.write(chunk).replace(/\x1b\[[0-9;]*[A-Za-z~]/g, '')
      for (let i = 0; i < text.length; i++) {
        const c = text[i]
        if (c === '\r' || c === '\n') {
          const extra = text.slice(i + 1).replace(/[\r\n]/g, '')
          return finish(extra ? new Notice('여러 줄이 한꺼번에 들어왔습니다. 한 줄만 넣어 주세요.') : null)
        }
        if (c === '\x03' || c === '\x04') return finish(new Notice('그만두었습니다. 아무것도 바꾸지 않았습니다.'))
        if (c === '\x7f' || c === '\b') {
          if (value && !hidden) process.stdout.write('\b \b')
          value = value.slice(0, -1)
        } else if (c >= ' ' || c === '\t') {
          value += c
          if (!hidden) process.stdout.write(c)
        }
      }
    }
    // 안내를 내기 전에 화면 되비침부터 끕니다. 그 사이에 붙여 넣은 키가 보이면 안 됩니다.
    input.setRawMode(true)
    process.stdout.write(question)
    input.on('data', onData)
    input.resume()
  })
}

const HELP = `바른문자 AI 연결 도구

컴퓨터에 있는 AI 도구를 찾아 바른문자를 연결합니다.

사용법
  npx github:neoix-kr/barunsms-plugin [선택]

선택
  (없음)              도구를 찾아 보여 주고, 어디에 연결할지 묻습니다
  --all               묻지 않고 찾은 도구 모두에 연결합니다
  --only codex,cursor 적은 도구에만 연결합니다
  --list              찾기만 합니다
  --remove            연결을 모두 끊습니다(--only와 함께 쓸 수 있습니다)
  --help              이 안내를 보여 줍니다

도구 이름
  ${TOOLS.map((t) => t.id).join(', ')}

API 키는 물어볼 때 넣거나 환경 변수 BARUNSMS_API_KEY에 담아 주세요.
명령 뒤에 키를 적으면 명령 기록에 남으므로 받지 않습니다.`

const ALIASES = { 'claude-code': 'claude', copilot: 'vscode', code: 'vscode' }

function toolIds(list) {
  const ids = list.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).map((s) => ALIASES[s] || s)
  if (!ids.length || ids.some((id) => !TOOLS.some((t) => t.id === id))) {
    throw new Notice(`「--only」 뒤에는 도구 이름을 적어 주세요: ${TOOLS.map((t) => t.id).join(', ')}`)
  }
  return ids
}

export function parseArgs(argv) {
  const opts = { all: false, list: false, remove: false, help: false, only: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--all') opts.all = true
    else if (a === '--list') opts.list = true
    else if (a === '--remove') opts.remove = true
    else if (a === '--help' || a === '-h') opts.help = true
    else if (a === '--only') opts.only = toolIds(argv[++i] || '')
    else if (a.startsWith('--only=')) opts.only = toolIds(a.slice(7))
    // 모르는 인자는 키일 수 있어 화면에 되풀이하지 않습니다.
    else if (/bmk_/.test(a)) throw new Notice('API 키는 명령 뒤에 적지 말아 주세요. 방금 적으신 키가 명령 기록에 남았으니, 그 키는 폐기하고 새로 만들어 주세요.')
    else throw new Notice('알 수 없는 선택입니다. 「--help」로 쓸 수 있는 선택을 확인해 주세요.')
  }
  return opts
}

async function choose(found) {
  if (!process.stdin.isTTY) throw new Notice('답을 받을 수 없는 곳에서 실행했습니다. 「--all」이나 「--only」를 붙여 주세요.')
  const answer = await ask('\n연결할 도구의 번호를 쉼표로 적어 주세요. 모두 연결하려면 엔터만 눌러 주세요: ', false)
  if (!answer.trim()) return found
  const picks = answer.split(/[,\s]+/).filter(Boolean)
  if (picks.some((n) => !/^\d+$/.test(n) || !found[n - 1])) throw new Notice('목록에 있는 번호를 적어 주세요. 아무것도 바꾸지 않았습니다.')
  return found.filter((_, i) => picks.map(Number).includes(i + 1))
}

async function readKey(env) {
  if (env.BARUNSMS_API_KEY) {
    say('\n환경 변수 BARUNSMS_API_KEY에 있는 키를 넣습니다.')
    return checkKey(env.BARUNSMS_API_KEY)
  }
  if (!process.stdin.isTTY) throw new Notice('API 키를 입력받을 수 없는 곳입니다. 환경 변수 BARUNSMS_API_KEY에 담아 주세요.')
  say('\n홈페이지의 「AI 플러그인 연결」이나 「API 연동」에서 만든 API 키를 붙여 넣고 엔터를 눌러 주세요. 글자는 화면에 보이지 않습니다.')
  return checkKey(await ask('API 키: ', true))
}

export async function main(argv = process.argv.slice(2), env = process.env, platform = process.platform) {
  const opts = parseArgs(argv)
  if (opts.help) { say(HELP); return 0 }
  if (!opts.list) refuseSudo(env)

  const home = (platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir()
  // BARUNSMS_APPS_DIR 는 시험할 때 앱 폴더를 바꾸는 데만 씁니다.
  const appDirs = env.BARUNSMS_APPS_DIR ? [env.BARUNSMS_APPS_DIR]
    : platform === 'darwin' ? ['/Applications', path.join(home, 'Applications')] : []
  const base = {
    env, platform,
    loc: locations({ env, platform, home }),
    hasApp: (name) => appDirs.some((d) => fs.existsSync(path.join(d, name))),
  }
  const url = opts.remove || opts.list ? null : serverUrl(env)

  let found = detect(base)
  if (opts.only) {
    for (const id of opts.only) {
      if (!found.some((f) => f.tool.id === id)) say(yellow(`${TOOLS.find((t) => t.id === id).label}: 이 컴퓨터에서 찾지 못해 건너뜁니다.`))
    }
    found = found.filter((f) => opts.only.includes(f.tool.id))
  }
  if (!found.length) {
    say('연결할 수 있는 AI 도구를 찾지 못했습니다.')
    return opts.list || opts.remove ? 0 : 1
  }

  say(bold('찾은 도구'))
  found.forEach((f, i) => say(`  ${i + 1}. ${f.tool.label}`))
  if (opts.list) return 0

  let key = null
  if (!opts.remove) {
    if (!opts.all && !opts.only) found = await choose(found)
    key = await readKey(env)
  }

  say()
  let done = 0
  let failed = 0
  for (const f of found) {
    const ctx = { ...base, url, key, found: f }
    const label = f.tool.label
    try {
      const changed = f.tool.make(ctx)[opts.remove ? 'remove' : 'add'](ctx)
      // 글이 돌아오면 손대지 않은 까닭입니다.
      if (typeof changed === 'string') say(`${label}: 건너뛰었습니다. ${changed}`)
      else if (!opts.remove) { done++; say(green(`${label}: 설정을 넣었습니다`) + (changed ? '' : ' (이미 같은 내용이 있습니다)')) }
      else if (changed) { done++; say(green(`${label}: 연결을 끊었습니다`)) }
      else say(`${label}: 건너뛰었습니다. 연결한 것이 없습니다.`)
    } catch (e) {
      failed++
      // 뜻밖의 오류 글에는 무엇이 섞일지 몰라 오류 이름표만 보입니다.
      const why = e instanceof Notice ? e.message : `설정을 쓰지 못했습니다(${e.code || '알 수 없는 오류'}).`
      say(yellow(`${label}: 건너뛰었습니다. ${why}`))
      if (e.manual) say(`직접 넣거나 고칠 내용\n${e.manual.replace(/^/gm, '    ')}`)
    }
  }

  if (done && !opts.remove) {
    say(`\n${SAY}`)
    say(IP_NOTE)
  } else if (done) {
    say('\n도구를 새로 열면 적용됩니다.')
  }
  return failed ? 1 : 0
}

function isEntry() {
  try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)) } catch { return false }
}

if (isEntry()) {
  main().then(
    (code) => { process.exitCode = code },
    (e) => {
      process.stderr.write((e instanceof Notice ? e.message : `실행하지 못했습니다(${e.code || '알 수 없는 오류'}).`) + '\n')
      process.exitCode = 1
    },
  )
}
