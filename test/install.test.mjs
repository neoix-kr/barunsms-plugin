// 설치 도구 시험. 진짜 홈 폴더는 쓰지 않고, 시험마다 임시 폴더를 만들어 그 안에서만 돌립니다.
// 이 컴퓨터에 깔린 codex, gemini, claude 로 다시 읽히는지까지 보려면 BARUNSMS_REAL=1 을 붙입니다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { checkKey, refuseSudo, serverUrl, locations, which, spawnSpec, jsonSet, jsonRemove, tomlSet, tomlRemove, parseArgs, maskKeys, DEFAULT_URL } from '../bin/barunsms.mjs'

const BIN = fileURLToPath(new URL('../bin/barunsms.mjs', import.meta.url))
const URL_TEST = 'http://127.0.0.1:3099/api/v1/mcp'
const KEY = 'bmk_test_' + 'A1b2'.repeat(8)

// 가짜 claude: 받은 인자를 적고, 일부러 키를 오류 출력에 흘립니다.
const FAKE_CLAUDE = `#!${process.execPath}
const fs = require('fs'), path = require('path')
const a = process.argv.slice(2), f = path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json')
fs.appendFileSync(f + '.args', JSON.stringify({ a, envKey: 'BARUNSMS_API_KEY' in process.env }) + '\\n')
process.stderr.write(a.join(' ')); process.stdout.write(a.join(' '))
if (process.env.FAKE_FAIL) process.exit(1)
const d = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f)) : {}
d.mcpServers ||= {}
if (a[1] === 'add') { if (d.mcpServers.barunsms) process.exit(1); d.mcpServers.barunsms = { url: a[7], header: a[9] } }
if (a[1] === 'remove') { if (!d.mcpServers.barunsms) process.exit(1); delete d.mcpServers.barunsms }
fs.writeFileSync(f, JSON.stringify(d))
`

function sandbox(t, extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'barunsms-test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const home = path.join(root, 'home')
  const bin = path.join(root, 'bin')
  const apps = path.join(root, 'apps')
  for (const d of [home, bin, apps]) fs.mkdirSync(d)
  const env = {
    HOME: home, USERPROFILE: home, PATH: bin,
    CODEX_HOME: path.join(home, '.codex'), GEMINI_CLI_HOME: home,
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'), APPDATA: path.join(home, 'AppData'),
    BARUNSMS_APPS_DIR: apps, BARUNSMS_MCP_URL: URL_TEST, BARUNSMS_API_KEY: KEY, ...extra,
  }
  const loc = locations({ env, platform: process.platform, home })
  const cli = (args, more = {}) => {
    const r = spawnSync(process.execPath, [BIN, ...args], { env: { ...env, ...more }, encoding: 'utf8', input: '', timeout: 30000 })
    const out = r.stdout + r.stderr
    assert.ok(!out.includes(KEY), '키가 화면에 나왔습니다')
    return { code: r.status, out }
  }
  const write = (file, text, mode) => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
    if (mode) fs.chmodSync(file, mode)
  }
  const fake = (name, body) => write(path.join(bin, name), body, 0o755)
  return { root, home, bin, apps, env, loc, cli, write, fake }
}
const read = (f) => fs.readFileSync(f, 'utf8')
const mode = (f) => fs.statSync(f).mode & 0o777

const OTHER_TOML = `# 내 설정
model = "o3"   # 끝 주석
notes = """
[mcp_servers.barunsms]
이 줄은 글 속입니다
"""
list = [
  [1, 2],
]

[mcp_servers.other]
command = "npx"
args = ["-y", "[x]#"]

# 다음 표 설명
[profiles.fast]
model = 'o4'
`
const other = (key) => `{\n    "theme": "dark",\n    "big": 12345678901234567890,\n    "${key}": {\n        "other": { "url": "https://example.invalid/mcp", "args": ["}", "\\"{"] }\n    }\n}\n`

// 도구마다 [이름, 설정 파일, 처음 내용, 우리 항목을 꺼내는 법]
const JSON_TOOLS = [
  ['gemini', 'gemini', 'mcpServers', { httpUrl: URL_TEST }],
  ['cursor', 'cursor', 'mcpServers', { url: URL_TEST }],
  ['windsurf', 'windsurf', 'mcpServers', { serverUrl: URL_TEST }],
  ['antigravity', 'antigravity', 'mcpServers', { serverUrl: URL_TEST }],
  ['kiro', 'kiro', 'mcpServers', { url: URL_TEST }],
  ['vscode', 'vscode', 'servers', { type: 'http', url: URL_TEST }],
  ['vscode', 'copilot', 'mcpServers', { type: 'http', url: URL_TEST, tools: ['*'] }],
  ['opencode', 'opencode', 'mcp', { type: 'remote', url: URL_TEST, oauth: false }],
]
const headers = { Authorization: `Bearer ${KEY}` }

function setupAll(s) {
  for (const [, file, key] of JSON_TOOLS) s.write(s.loc[file], other(key), 0o644)
  s.write(s.loc.codex, OTHER_TOML, 0o644)
  s.write(s.loc.claudeState, '{"mcpServers":{"other":{"url":"x"}}}')
  s.fake('claude', FAKE_CLAUDE)
}

test('아홉 도구를 붙이고, 두 번 돌려도 하나이며, 떼면 처음 글자 그대로입니다', (t) => {
  const s = sandbox(t)
  setupAll(s)
  const first = s.cli(['--all'])
  assert.equal(first.code, 0, first.out)
  assert.equal(first.out.match(/설정을 넣었습니다/g).length, 9, first.out)

  const snapshot = () => [...JSON_TOOLS.map(([, f]) => read(s.loc[f])), read(s.loc.codex)]
  const added = snapshot()
  for (const [, file, key, want] of JSON_TOOLS) {
    const data = JSON.parse(read(s.loc[file]))
    assert.deepEqual(data[key].barunsms, { ...want, headers }, file)
    assert.ok(data[key].other, file)
    assert.equal(mode(s.loc[file]), 0o600, file)
    assert.equal(read(s.loc[file] + '.barunsms-backup'), other(key), file)
    // 우리 항목을 뺀 나머지 글자가 그대로인지
    assert.equal(jsonRemove(read(s.loc[file]), [key, 'barunsms']), other(key), file)
  }
  assert.ok(read(s.loc.codex).startsWith(OTHER_TOML))
  assert.equal(read(s.loc.codex).match(/^\[mcp_servers\.barunsms\]$/gm).length, 2, '글 속의 한 줄과 우리 표 하나')

  assert.equal(s.cli(['--all']).code, 0)
  assert.deepEqual(snapshot(), added)
  const args = read(s.loc.claudeState + '.args').trim().split('\n').map(JSON.parse)
  assert.ok(args.every((x) => !x.envKey), '다른 프로그램에 키 환경 변수를 넘기지 않습니다')
  assert.deepEqual(args.find((x) => x.a[1] === 'add').a, ['mcp', 'add', '--transport', 'http', '--scope', 'user', 'barunsms', URL_TEST, '--header', `Authorization: Bearer ${KEY}`])
  assert.equal(Object.keys(JSON.parse(read(s.loc.claudeState)).mcpServers).length, 2)

  const off = s.cli(['--remove'], { BARUNSMS_API_KEY: '' })
  assert.equal(off.code, 0, off.out)
  assert.equal(off.out.match(/연결을 끊었습니다/g).length, 9, off.out)
  for (const [, file, key] of JSON_TOOLS) assert.equal(read(s.loc[file]), other(key), file)
  assert.equal(read(s.loc.codex), OTHER_TOML)
  assert.deepEqual(Object.keys(JSON.parse(read(s.loc.claudeState)).mcpServers), ['other'])
  assert.match(s.cli(['--remove']).out, /연결한 것이 없습니다/)
})

test('설정 파일이 없던 도구는 600 으로 새로 만들고, 없는 도구의 폴더는 만들지 않습니다', (t) => {
  const s = sandbox(t)
  fs.mkdirSync(s.loc.cursorDir)
  fs.mkdirSync(path.join(s.apps, 'Kiro.app'))
  const r = s.cli(['--all'])
  assert.equal(r.code, 0, r.out)
  assert.equal(mode(s.loc.cursor), 0o600)
  assert.equal(mode(s.loc.kiro), 0o600)
  assert.deepEqual(fs.readdirSync(s.home).sort(), ['.cursor', '.kiro'])
})

test('도구가 하나도 없으면 아무것도 만들지 않습니다', (t) => {
  const s = sandbox(t)
  assert.match(s.cli(['--all']).out, /찾지 못했습니다/)
  assert.deepEqual(fs.readdirSync(s.home), [])
})

test('주석이 있거나 깨진 JSON 은 덮지 않고 넣을 내용을 보여 줍니다', (t) => {
  for (const bad of ['{\n  // 주석\n  "mcpServers": {}\n}\n', '{ "mcpServers": ', '[1]', '{"mcpServers": []}', '{"a":1,}']) {
    const s = sandbox(t)
    s.write(s.loc.cursor, bad)
    s.write(s.loc.kiro, '{}')
    const r = s.cli(['--all'])
    assert.equal(r.code, 1, bad)
    assert.equal(read(s.loc.cursor), bad)
    assert.ok(!fs.existsSync(s.loc.cursor + '.barunsms-backup'))
    assert.match(r.out, /<내 API 키>/)
    assert.match(r.out, /키로: 설정을 넣었습니다/)
  }
})

test('쓸 수 없는 폴더면 그대로 두고 넣을 내용을 보여 줍니다', { skip: process.getuid?.() === 0 }, (t) => {
  const s = sandbox(t)
  s.write(s.loc.cursor, '{}')
  fs.chmodSync(s.loc.cursorDir, 0o500)
  const r = s.cli(['--all'])
  fs.chmodSync(s.loc.cursorDir, 0o700)
  assert.equal(r.code, 1)
  assert.match(r.out, /설정을 쓰지 못했습니다\(EACCES\)/)
  assert.match(r.out, /직접 넣거나 고칠 내용[\s\S]*<내 API 키>/)
  assert.deepEqual(fs.readdirSync(s.loc.cursorDir), ['mcp.json'])
  assert.equal(read(s.loc.cursor), '{}')
})

test('심볼릭 링크는 가리키는 파일을 고치고 링크는 남깁니다', (t) => {
  const s = sandbox(t)
  const real = path.join(s.root, 'dotfiles', 'mcp.json')
  s.write(real, other('mcpServers'), 0o400)
  fs.mkdirSync(s.loc.cursorDir)
  fs.symlinkSync(real, s.loc.cursor)
  assert.equal(s.cli(['--all']).code, 0)
  assert.ok(fs.lstatSync(s.loc.cursor).isSymbolicLink())
  assert.ok(JSON.parse(read(real)).mcpServers.barunsms)
  assert.equal(mode(real), 0o400, '권한을 넓히지 않습니다')
})

test('사본에는 키를 남기지 않습니다', (t) => {
  const s = sandbox(t)
  s.write(s.loc.cursor, '{}')
  s.write(s.loc.codex, '')
  s.cli(['--all'])
  s.cli(['--remove'], { BARUNSMS_API_KEY: '' })
  for (const f of [s.loc.cursor, s.loc.codex]) {
    assert.ok(!read(f).includes(KEY), f)
    assert.ok(!read(f + '.barunsms-backup').includes(KEY), f)
  }
  assert.equal(maskKeys(`Bearer ${KEY}, bmk_otp_Zz9`), 'Bearer <내 API 키>, <내 API 키>')
})

test('UTF-8 이 아닌 설정 파일은 손대지 않고 넣을 내용을 보여 줍니다', (t) => {
  // 한글 윈도우의 CP949 로 적은 「메모」, 파워셸이 만드는 UTF-16
  const cp949 = Buffer.from([0xb8, 0xde, 0xb8, 0xf0])
  for (const [name, bytes] of [
    ['cursor', Buffer.concat([Buffer.from('{ "'), cp949, Buffer.from('": 1 }')])],
    ['codex', Buffer.concat([Buffer.from('# '), cp949, Buffer.from('\nmodel = "o3"\n')])],
    ['codex', Buffer.from('\ufeffmodel = "o3"\n', 'utf16le')],
  ]) {
    const s = sandbox(t)
    s.write(s.loc[name], bytes)
    for (const args of [['--all'], ['--remove']]) {
      const r = s.cli(args)
      assert.equal(r.code, 1, r.out)
      assert.match(r.out, /UTF-8로 저장되어 있지 않아/)
      assert.match(r.out, /직접 넣거나 고칠 내용/)
      assert.deepEqual(fs.readFileSync(s.loc[name]), bytes, name)
      assert.ok(!fs.existsSync(s.loc[name] + '.barunsms-backup'))
    }
  }
})

test('이상한 키는 거절하고 아무것도 바꾸지 않습니다', (t) => {
  const s = sandbox(t)
  fs.mkdirSync(s.loc.cursorDir)
  for (const bad of [' ' + KEY, KEY + '\n', KEY + '\r\n' + KEY, `"${KEY}"`, KEY + '&calc', '%PATH%', '키', 'sk-ant-abc123', 'bmk_live_', 'bmk_otp_' + 'A1b2'.repeat(8), 'Bearer ' + KEY]) {
    assert.throws(() => checkKey(bad), JSON.stringify(bad))
    const r = s.cli(['--all'], { BARUNSMS_API_KEY: bad })
    assert.equal(r.code, 1)
    assert.ok(!fs.existsSync(s.loc.cursor))
  }
  assert.throws(() => checkKey(''))
  assert.equal(checkKey(KEY), KEY)
})

test('키를 인자로 주면 받지 않고, 그 값을 되풀이하지 않습니다', (t) => {
  const s = sandbox(t)
  for (const args of [[KEY], ['--key', KEY], ['bmk_live_abcDEF123'], [`--only=${KEY}`]]) {
    const r = s.cli(args)
    assert.equal(r.code, 1)
    assert.ok(!r.out.includes('abcDEF123'))
  }
  assert.throws(() => parseArgs(['--only', 'nothing']))
  assert.deepEqual(parseArgs(['--only', 'codex,copilot']).only, ['codex', 'vscode'])
})

test('--list, --only, --help', (t) => {
  const s = sandbox(t)
  setupAll(s)
  const list = s.cli(['--list'], { BARUNSMS_API_KEY: '' })
  assert.equal(list.code, 0)
  assert.equal(list.out.match(/^ {2}\d+\. /gm).length, 9)
  assert.equal(read(s.loc.cursor), other('mcpServers'))
  assert.equal(s.cli(['--only', 'cursor,codex']).code, 0)
  assert.equal(read(s.loc.kiro), other('mcpServers'))
  assert.ok(read(s.loc.cursor).includes('barunsms'))
  assert.match(s.cli(['--help']).out, /--remove/)
  assert.match(s.cli([], {}).out, /「--all」이나 「--only」/)
  assert.match(s.cli(['--only', 'cursor']).out, /환경 변수 BARUNSMS_API_KEY에 있는 키/)
})

test('다른 편집기가 깐 code 명령만 보고 VS Code 설정을 만들지 않습니다', (t) => {
  const s = sandbox(t)
  for (const name of ['code', 'copilot', 'cursor', 'windsurf']) s.fake(name, '#!/bin/sh\n')
  assert.match(s.cli(['--all']).out, /찾지 못했습니다/)
  assert.deepEqual(fs.readdirSync(s.home), [])
})

test('sudo 로는 돌리지 않습니다', () => {
  assert.throws(() => refuseSudo({ SUDO_UID: '501' }, 0), /sudo를 빼고/)
  refuseSudo({ SUDO_UID: '501' }, 501)
  refuseSudo({}, 0) // 컨테이너처럼 처음부터 root 인 곳
  refuseSudo({}, undefined) // 윈도우
})

test('claude 명령이 실패해도 그 출력은 옮기지 않습니다', (t) => {
  const s = sandbox(t, { FAKE_FAIL: '1' })
  s.fake('claude', FAKE_CLAUDE)
  fs.mkdirSync(s.loc.claudeDir)
  const r = s.cli(['--all'])
  assert.equal(r.code, 1)
  assert.match(r.out, /명령이 실패했습니다/)
})

test('claude 명령이 없으면 넣을 명령을 보여 줍니다', (t) => {
  const s = sandbox(t)
  fs.mkdirSync(s.loc.claudeDir)
  const r = s.cli(['--all'])
  assert.equal(r.code, 1)
  assert.match(r.out, /claude mcp add .*<내 API 키>/)
})

test('클로드 코드에 플러그인이 있으면 그 연결을 덮지 않습니다', (t) => {
  const s = sandbox(t)
  s.fake('claude', FAKE_CLAUDE)
  s.write(s.loc.claudeSettings, '{"enabledPlugins":{"barunsms@barunsms":true}}')
  const add = s.cli(['--all'])
  assert.equal(add.code, 0, add.out)
  assert.match(add.out, /플러그인으로 이미 설치되어 있습니다.*\/plugin configure barunsms@barunsms/)
  assert.ok(!fs.existsSync(s.loc.claudeState))
  assert.match(s.cli(['--remove']).out, /claude plugin uninstall barunsms@barunsms/)
  // 직접 넣은 연결이 이미 있으면 그것이 쓰이므로 새 키로 바꿉니다.
  s.write(s.loc.claudeState, '{"mcpServers":{"barunsms":{"url":"옛 주소"}}}')
  assert.match(s.cli(['--all']).out, /클로드 코드: 설정을 넣었습니다/)
  assert.equal(JSON.parse(read(s.loc.claudeState)).mcpServers.barunsms.url, URL_TEST)
  // 꺼 둔 플러그인은 없는 것과 같습니다.
  s.write(s.loc.claudeSettings, '{"enabledPlugins":{"barunsms@barunsms":false}}')
  s.write(s.loc.claudeState, '{}')
  assert.match(s.cli(['--all']).out, /클로드 코드: 설정을 넣었습니다/)
})

test('오픈코드 2 판은 mcp.servers 아래에 적고, .jsonc 만 있으면 새 파일을 만들지 않습니다', (t) => {
  const s = sandbox(t)
  s.fake('opencode', '#!/bin/sh\necho 2.0.1\n')
  s.write(s.loc.opencodeJsonc, '{"mcp":{"barunsms":{"type":"remote","url":"1 판 때 넣은 것"}}}')
  assert.equal(s.cli(['--all']).code, 0)
  assert.deepEqual(JSON.parse(read(s.loc.opencodeJsonc)).mcp, { servers: { barunsms: { type: 'remote', url: URL_TEST, oauth: false, headers } } })
  assert.ok(!fs.existsSync(s.loc.opencode))
  s.cli(['--remove'])
  assert.equal(JSON.parse(read(s.loc.opencodeJsonc)).mcp.servers.barunsms, undefined)
})

test('config.toml 의 여러 모양', () => {
  const put = (text) => tomlSet(text, URL_TEST, KEY)
  const block = put('')
  assert.equal(put(block), block)
  assert.equal(tomlRemove(put(OTHER_TOML)), OTHER_TOML)
  // 옛 우리 표(아래 표 포함)를 바꾸고 둘레는 그대로 둡니다
  const old = 'a = 1\n\n[mcp_servers."barunsms"]\nurl = "옛 주소"\nargs = [\n  "x",\n]\n\n[mcp_servers.z]\nb = 2\n\n[mcp_servers.barunsms.http_headers]\nAuthorization = "옛 값"\n\n# 남길 주석\n[t]\n'
  const next = put(old)
  assert.ok(!next.includes('옛'), next)
  assert.equal(next, 'a = 1\n\n' + block + '\n[mcp_servers.z]\nb = 2\n\n\n# 남길 주석\n[t]\n')
  const crlf = 'a = 1\r\n'
  assert.ok(!/(?<!\r)\n/.test(put(crlf)))
  assert.equal(tomlRemove(put(crlf)), crlf)
  for (const bad of ['mcp_servers = { a = { url = "x" } }\n', '[mcp_servers]\nbarunsms = { url = "x" }\n', 'mcp_servers.barunsms.url = "x"\n', 'a = """\n열린 글\n', '[[mcp_servers.barunsms]]\n']) {
    assert.throws(() => put(bad), bad)
  }
})

test('JSON 고치기의 여러 모양', () => {
  const v = { url: 'u' }
  for (const text of ['{}', '{"a":1}', '{ "s": {} }', '\ufeff{\r\n\t"s": {\r\n\t\t"x": 1\r\n\t}\r\n}\r\n', '{"s":{"x":{}}}', '']) {
    const next = jsonSet(text, ['s', 'barunsms'], v)
    assert.deepEqual(JSON.parse(next.replace('\ufeff', '')).s.barunsms, v, next)
    assert.equal(jsonSet(next, ['s', 'barunsms'], v), next)
    assert.equal(JSON.parse(jsonRemove(next, ['s', 'barunsms']).replace('\ufeff', '')).s.barunsms, undefined)
  }
  assert.equal(jsonRemove('{"s":{"barunsms":1,"barunsms":2,"y":3}}', ['s', 'barunsms']), '{"s":{"y":3}}')
})

test('주소는 운영 주소이거나 이 컴퓨터 안만 됩니다', () => {
  assert.equal(serverUrl({}), DEFAULT_URL)
  assert.equal(serverUrl({ BARUNSMS_MCP_URL: URL_TEST }), URL_TEST)
  for (const bad of ['https://example.com/mcp', 'http://127.0.0.1.example.com/', 'http://a@localhost/', 'file://localhost/x', 'x']) {
    assert.throws(() => serverUrl({ BARUNSMS_MCP_URL: bad }), bad)
  }
})

test('판 번호, 주소, 보내는 순서 안내가 도구마다 같습니다', () => {
  const file = (f) => read(fileURLToPath(new URL('../' + f, import.meta.url)))
  const json = (f) => JSON.parse(file(f))
  const { version } = json('package.json')
  for (const f of ['gemini-extension.json', 'plugins/barunsms/.claude-plugin/plugin.json', 'plugins/barunsms/.codex-plugin/plugin.json']) assert.equal(json(f).version, version, f)
  assert.equal(json('gemini-extension.json').mcpServers.barunsms.httpUrl, DEFAULT_URL)
  for (const f of ['plugins/barunsms/.mcp.json', 'plugins/barunsms/codex.mcp.json']) assert.equal(json(f).mcpServers.barunsms.url, DEFAULT_URL, f)
  assert.equal(file('skills/barunsms-send/SKILL.md'), file('plugins/barunsms/skills/barunsms-send/SKILL.md'))
})

test('윈도우와 리눅스의 자리', () => {
  const env = { APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }
  const win = locations({ env, platform: 'win32', home: 'C:\\Users\\a' })
  assert.equal(win.vscode, 'C:\\Users\\a\\AppData\\Roaming\\Code\\User\\mcp.json')
  assert.equal(win.codex, 'C:\\Users\\a\\.codex\\config.toml')
  assert.equal(win.cursor, 'C:\\Users\\a\\.cursor\\mcp.json')
  assert.equal(locations({ env: {}, platform: 'linux', home: '/home/a' }).vscode, '/home/a/.config/Code/User/mcp.json')
  assert.equal(which('없는명령', { PATH: 'C:\\x;C:\\y' }, 'win32'), null)
  const sp = spawnSpec('win32', 'C:\\Program Files\\n\\claude.cmd', ['mcp', 'add', 'Authorization: Bearer k'])
  assert.equal(sp.file, 'cmd.exe')
  assert.equal(sp.args[3], '""C:\\Program Files\\n\\claude.cmd" "mcp" "add" "Authorization: Bearer k""')
  assert.equal(spawnSpec('win32', 'C:\\c.exe', ['a']).file, 'C:\\c.exe')
})

// 가짜 터미널에서 돌리며 [기다릴 글, 칠 글] 을 차례로 넣습니다.
const PTY = `
import os, pty, select, sys, time
steps = [os.fsencode(s) for s in sys.argv[3:]]
pid, fd = pty.fork()
if pid == 0:
    os.execv(sys.argv[1], sys.argv[1:3])
seen, end = b'', time.time() + 20
while time.time() < end:
    if not select.select([fd], [], [], 1)[0]:
        continue
    try:
        data = os.read(fd, 4096)
    except OSError:
        break
    if not data:
        break
    os.write(1, data)
    seen += data
    if steps and steps[0] in seen:
        os.write(fd, steps[1] + b'\\r')
        seen, steps = b'', steps[2:]
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
`
const python = process.platform !== 'win32' && which('python3', process.env, process.platform)

test('손으로 넣은 키는 화면에 보이지 않습니다', { skip: !python }, (t) => {
  const s = sandbox(t)
  fs.mkdirSync(s.loc.cursorDir)
  fs.mkdirSync(s.loc.kiroDir)
  const env = { ...s.env }
  delete env.BARUNSMS_API_KEY
  const r = spawnSync(python, ['-c', PTY, process.execPath, BIN, '눌러 주세요: ', '1', 'API 키: ', KEY], { env, encoding: 'utf8', timeout: 30000 })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /커서: 설정을 넣었습니다/)
  assert.ok(!r.stdout.includes('bmk_test') && !r.stdout.includes('A1b2'), r.stdout)
  assert.ok(read(s.loc.cursor).includes(KEY))
  assert.ok(!fs.existsSync(s.loc.kiro))
})

test('깔려 있는 codex, gemini, claude 가 읽습니다', { skip: !process.env.BARUNSMS_REAL, timeout: 200000 }, async (t) => {
  const s = sandbox(t)
  const PATH = process.env.PATH
  s.env.PATH = PATH
  s.write(s.loc.codex, 'model = "o3"\n')
  s.write(s.loc.gemini, '{}')
  fs.mkdirSync(s.loc.claudeDir)
  const r = s.cli(['--only', 'codex,gemini,claude'])
  assert.equal(r.code, 0, r.out)
  assert.equal(s.cli(['--only', 'codex,gemini,claude']).code, 0, '두 번째')
  // 가짜 서버가 답할 수 있게 비동기로 돌립니다
  const tool = (cmd, args) => new Promise((done) => {
    const p = spawn(cmd, args, { env: s.env, cwd: s.home, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 })
    let out = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (out += d))
    p.on('close', () => done(out.replaceAll(KEY, '<키>')))
  })
  for (const [cmd, args] of [['codex', ['mcp', 'list']], ['codex', ['mcp', 'get', 'barunsms']], ['gemini', ['mcp', 'list']], ['claude', ['mcp', 'list']]]) {
    const out = await tool(cmd, args)
    t.diagnostic(`${cmd} ${args.join(' ')}\n${out}`)
    assert.match(out, /barunsms/, cmd)
  }
  assert.equal(s.cli(['--remove', '--only', 'codex,gemini,claude']).code, 0)
  for (const [cmd, args] of [['codex', ['mcp', 'list']], ['gemini', ['mcp', 'list']], ['claude', ['mcp', 'list']]]) {
    const out = await tool(cmd, args)
    t.diagnostic(`뗀 뒤 ${cmd}\n${out}`)
    assert.doesNotMatch(out, /barunsms/, cmd)
  }
})
