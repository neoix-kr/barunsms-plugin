// 설치 도구 시험. 진짜 홈 폴더는 쓰지 않고, 시험마다 임시 폴더를 만들어 그 안에서만 돌립니다.
// 이 컴퓨터에 깔린 codex, gemini, claude 로 다시 읽히는지까지 보려면 BARUNSMS_REAL=1 을 붙입니다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { checkKey, serverUrl, locations, which, spawnSpec, jsonSet, jsonRemove, tomlSet, tomlRemove, parseArgs, maskKeys, DEFAULT_URL } from '../bin/barunsms.mjs'

const BIN = fileURLToPath(new URL('../bin/barunsms.mjs', import.meta.url))
const URL_TEST = 'http://127.0.0.1:3099/api/v1/mcp'
const KEY = 'barun-test-key-0001'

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
  ['opencode', 'opencode', 'mcp', { type: 'remote', url: URL_TEST, oauth: false, enabled: true }],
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
  assert.equal(first.out.match(/연결했습니다/g).length, 9, first.out)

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
    assert.match(r.out, /키로: 연결했습니다/)
  }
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
  const key = 'bmk_test_' + 'A1b2'.repeat(8)
  s.write(s.loc.cursor, '{}')
  s.cli(['--all'], { BARUNSMS_API_KEY: key })
  s.cli(['--remove'], { BARUNSMS_API_KEY: '' })
  assert.ok(!read(s.loc.cursor + '.barunsms-backup').includes(key))
  assert.ok(!read(s.loc.cursor).includes(key))
  assert.equal(maskKeys(`Bearer ${key}`), 'Bearer <내 API 키>')
})

test('이상한 키는 거절하고 아무것도 바꾸지 않습니다', (t) => {
  const s = sandbox(t)
  fs.mkdirSync(s.loc.cursorDir)
  for (const bad of ['a b', 'abc\n', 'a\r\nb', '"abc"', "a'b", 'a&calc', '%PATH%', '키', ' abc']) {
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
})

test('claude 명령이 실패해도 그 출력은 옮기지 않습니다', (t) => {
  const s = sandbox(t, { FAKE_FAIL: '1' })
  s.fake('claude', FAKE_CLAUDE)
  fs.mkdirSync(s.loc.claudeDir)
  const r = s.cli(['--all'])
  assert.equal(r.code, 1)
  assert.match(r.out, /명령이 실패했습니다/)
})

test('오픈코드 2 판은 mcp.servers 아래에 적고, .jsonc 만 있으면 새 파일을 만들지 않습니다', (t) => {
  const s = sandbox(t)
  s.fake('opencode', '#!/bin/sh\necho 2.0.1\n')
  s.write(s.loc.opencodeJsonc, '{}')
  assert.equal(s.cli(['--all']).code, 0)
  assert.ok(JSON.parse(read(s.loc.opencodeJsonc)).mcp.servers.barunsms)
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

test('손으로 넣은 키는 화면에 보이지 않습니다', { skip: !fs.existsSync('/usr/bin/expect') }, (t) => {
  const s = sandbox(t)
  fs.mkdirSync(s.loc.cursorDir)
  fs.mkdirSync(s.loc.kiroDir)
  const script = path.join(s.root, 'a.exp')
  s.write(script, `set timeout 15
spawn -noecho ${process.execPath} ${BIN}
expect "모두): "
send "1\\r"
expect "API 키: "
send "${KEY}\\r"
expect eof
catch wait r
exit [lindex $r 3]
`)
  const env = { ...s.env }
  delete env.BARUNSMS_API_KEY
  const r = spawnSync('/usr/bin/expect', ['-f', script], { env, encoding: 'utf8', timeout: 30000 })
  assert.equal(r.status, 0, r.stdout)
  assert.ok(!r.stdout.includes(KEY) && !r.stdout.includes('barun-test'), r.stdout)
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
