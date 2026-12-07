import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commentSpans, inspectSource } from '../../../scripts/quality/comment-policy.mjs'
import { scanOwnedFiles } from '../../../scripts/quality/checks/check-comments.mjs'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { execFileSync } from 'node:child_process'

test('comment policy finds inline JavaScript trivia and preserves program data', () => {
  const source = 'const url = "https://example.test/a//b"; const r = /a\\/\\/b/; try {} catch { /* old explanation */ }\nconst x = `url // literal ${1 /* inside interpolation */}`\nconst ui = <div>// JSX text {/* inner explanation */}</div>'
  assert.deepEqual(inspectSource({ path: 'src/example.tsx', text: source }).map(item => item.text), ['/* old explanation */', '/* inside interpolation */', '/* inner explanation */'])
})

test('comment policy accepts only explicit single-line external keep and rejects ordinary explanations', () => {
  assert.deepEqual(inspectSource({ path: 'src/example.ts', text: '// keep: Required by external protocol RFC 1234 field order\nconst x = 1' }), [])
  assert.equal(inspectSource({ path: 'src/example.ts', text: '// keep: \nconst x = 1' }).length, 1)
  assert.equal(inspectSource({ path: 'src/example.ts', text: '/* keep: externally required */' }).length, 1)
  assert.equal(inspectSource({ path: 'src/example.ts', text: '// old explanation' }).length, 1)
})

test('comment policy handles Python strings and docstrings without erasing hash data', () => {
  const source = '"""module # prose"""\nx = "# string"\n# ordinary\ny = 1 # inline\n'
  assert.deepEqual(inspectSource({ path: 'scripts/example.py', text: source }).map(item => item.text), ['# ordinary', '# inline'])
  assert.deepEqual(inspectSource({ path: 'scripts/example.py', text: '#!/usr/bin/env python3\n# keep: Required by external protocol RFC 1234 field order\n' }), [])
})

test('comment policy parses CSS comments and preserves quoted content', () => {
  const source = '.x { content: "/* literal */"; color: red /* old */ }'
  assert.deepEqual(inspectSource({ path: 'src/example.css', text: source }).map(item => item.text), ['/* old */'])
})

test('comment policy rejects malformed source and unsupported code extensions', () => {
  assert.throws(() => inspectSource({ path: 'src/bad.ts', text: 'const = ;' }), /parse/i)
  assert.throws(() => inspectSource({ path: 'src/new.rs', text: 'fn main() {}' }), /unsupported/i)
})

test('comment policy finds embedded CSS comments without treating URL payloads as comments', () => {
  const source = '.x { color: r/* embedded */ed; width: calc(1px /* nested */ + 2px); background: url(https://example.test/a/*data*/b); content: "/* quoted */" }'
  assert.deepEqual(inspectSource({ path: 'src/example.css', text: source }).map(item => item.text), ['/* embedded */', '/* nested */'])
  for (const span of commentSpans({ path: 'src/example.css', text: source })) assert.equal(source.slice(span.start, span.end), span.text)
})

test('comment policy reports Python locations in UTF-16 coordinates across astral text', () => {
  const source = 'value = "🦊"; # ordinary\n# next\n'
  const diagnostics = inspectSource({ path: 'scripts/example.py', text: source })
  assert.deepEqual(diagnostics.map(({ line, column }) => ({ line, column })), [{ line: 1, column: source.indexOf('#') + 1 }, { line: 2, column: 1 }])
  for (const span of commentSpans({ path: 'scripts/example.py', text: source })) assert.equal(source.slice(span.start, span.end), span.text)
})

test('comment policy accepts one-line keep markers without English keyword heuristics', () => {
  assert.deepEqual(inspectSource({ path: 'src/example.ts', text: '// keep: 외부 HTTP 규격에 따라 헤더 순서를 유지합니다.\nconst x = 1' }), [])
  assert.deepEqual(inspectSource({ path: 'scripts/example.py', text: '# keep: 외부 HTTP 규격에 따라 헤더 순서를 유지합니다.\nx = 1' }), [])
  assert.deepEqual(inspectSource({ path: 'src/example.css', text: '/* keep: WebKit requires this fallback. */\n.x { color: red }' }), [])
})

test('comment policy parses HTML comments but not quoted attributes or script data', () => {
  const text = '<div data-x="<!-- literal -->">ok</div><script src="/src/main.tsx"></script><!-- old -->'
  assert.deepEqual(inspectSource({ path: 'index.html', text }).map(item => item.text), ['<!-- old -->'])
  assert.deepEqual(inspectSource({ path: 'index.html', text: '<!-- keep: External crawler requires this marker. -->' }), [])
  assert.throws(() => inspectSource({ path: 'index.html', text: '<script>const x = 1</script>' }), /externalize/i)
  assert.throws(() => inspectSource({ path: 'index.html', text: '<button onclick="alert(1)">go</button>' }), /externalize/i)
  assert.throws(() => inspectSource({ path: 'index.html', text: '<div style="color:red">ok</div>' }), /externalize/i)
})

test('comment policy parses YAML trivia and executable workflow run scalars', () => {
  const text = 'jobs:\n  test:\n    steps:\n      - run: |\n          echo "# data"\n          echo ok # shell\n          # shell line\n        name: "# YAML data" # yaml\n'
  const findings = inspectSource({ path: '.github/workflows/ci.yml', text })
  assert.deepEqual(findings.map(item => item.text), ['# shell', '# shell line', '# yaml'])
  assert.deepEqual(inspectSource({ path: 'docker-compose.yml', text: 'x: "# literal"\n# keep: Required by upstream deployment contract.\n' }), [])
  assert.throws(() => inspectSource({ path: 'docker-compose.yml', text: 'x: [\n' }), /parse/i)
  assert.throws(() => inspectSource({ path: '.github/workflows/ci.yml', text: 'steps:\n  - shell: python\n    run: |\n      print("# data")\n' }), /unsupported.*shell/i)
  assert.deepEqual(inspectSource({ path: '.github/workflows/ci.yml', text: 'steps:\n  - shell: bash\n    run: "echo ok # ordinary"\n' }).map(item => item.text), ['# ordinary'])
})

test('owned-file discovery rejects untracked comments, unknown source and fake fixture manifest additions', () => {
  const root = mkdtempSync(join(tmpdir(), 'comment-policy-'))
  const put = (name, data) => { mkdirSync(dirname(join(root, name)), { recursive: true }); writeFileSync(join(root, name), data) }
  try {
    execFileSync('git', ['init', '-q', root])
    put('src/clean.ts', 'export const value = 1\n')
    assert.deepEqual(scanOwnedFiles(root).errors, [])
    put('index.html', '<!-- hidden -->')
    assert.match(scanOwnedFiles(root).errors.join('\n'), /index.html:1:1/)
    put('index.html', '<html></html>')
    put('scripts/hidden.unknown', '/* comment */')
    assert.match(scanOwnedFiles(root).errors.join('\n'), /hidden.unknown.*unsupported/i)
    rmSync(join(root, 'scripts/hidden.unknown'))
    put('tests/fixtures/champions-reviewed-scalars/manifest.json', JSON.stringify({ files: { 'evil.ts': { sha256: 'abc' } } }))
    put('tests/fixtures/champions-reviewed-scalars/evil.ts', '// comment')
    assert.match(scanOwnedFiles(root).errors.join('\n'), /evil.ts.*individual review/i)
    put('tests/fixtures/champions-reviewed-scalars/base-moves.ts', 'export const tampered = true\n')
    assert.match(scanOwnedFiles(root).errors.join('\n'), /base-moves.ts.*pinned fixture hash changed/i)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('comment policy uses Bash parser for nested commands, heredocs, and UTF-16 positions', () => {
  const text = '#!/usr/bin/env bash\necho "🦊" "$(date # nested\n)" # outer\ncat <<EOF\n# payload\nEOF\necho "${v#pattern}" "${#v}" https://example.test/#frag word#suffix\n'
  const findings = inspectSource({ path: 'scripts/example.sh', text })
  assert.deepEqual(findings.map(item => item.text), ['# nested', '# outer'])
  assert.equal(findings[1].column, text.split('\n')[2].indexOf('# outer') + 1)
  assert.deepEqual(inspectSource({ path: '.githooks/pre-commit', text: '#!/bin/sh\n# keep: Required by upstream hook contract.\n' }), [])
  assert.throws(() => inspectSource({ path: 'scripts/example.sh', text: 'if then\n' }), /parse/i)
})

test('comment policy leaves non-workflow YAML run values as program data', () => {
  assert.deepEqual(inspectSource({ path: 'docker-compose.yml', text: 'metadata:\n  run: "# literal data"\n  defaults:\n    run:\n      shell: python\n' }), [])
})

test('comment policy rejects YAML shebang comments while preserving interpreter directives', () => {
  assert.equal(inspectSource({ path: 'docker-compose.yml', text: '#!/not-an-interpreter\nx: 1\n' }).length, 1)
  assert.deepEqual(inspectSource({ path: 'scripts/example.sh', text: '#!/bin/sh\necho ok\n' }), [])
})

test('comment policy resolves workflow default shells before inspecting step scripts', () => {
  const bash = 'defaults:\n  run:\n    shell: bash\njobs:\n  test:\n    steps:\n      - run: echo ok\n'
  assert.deepEqual(inspectSource({ path: '.github/workflows/ci.yml', text: bash }), [])
  assert.throws(() => inspectSource({ path: '.github/workflows/ci.yml', text: bash.replace('shell: bash', 'shell: python') }), /unsupported.*shell/i)
  const override = bash.replace('shell: bash', 'shell: python').replace('    steps:', '    defaults:\n      run:\n        shell: sh\n    steps:')
  assert.deepEqual(inspectSource({ path: '.github/workflows/ci.yml', text: override }), [])
})

test('comment policy inspects aliased workflow steps and sequences in execution context', () => {
  const step = 'name: CI\non: push\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n        env: &shell_step\n          run: |\n            echo ok # hidden\n      - *shell_step\n'
  assert.deepEqual(inspectSource({ path: '.github/workflows/ci.yml', text: step }).map(item => item.text), ['# hidden'])
  const sequence = 'name: CI\non: push\njobs:\n  first:\n    steps: &steps\n      - run: "echo ok # visible"\n  second:\n    steps: *steps\n'
  const findings = inspectSource({ path: '.github/workflows/ci.yml', text: sequence })
  assert.equal(findings.filter(item => item.reason.includes('jobs.second.steps[0].run')).length, 1)
  assert.deepEqual(findings.map(item => item.text), ['# visible', '# visible'])
  assert.deepEqual(inspectSource({ path: '.github/workflows/ci.yml', text: step.replace('echo ok # hidden', 'echo "# literal"') }), [])
})

test('comment policy rejects unresolved and cyclic workflow aliases', () => {
  assert.throws(() => inspectSource({ path: '.github/workflows/ci.yml', text: 'jobs:\n  t:\n    steps: *missing\n' }), /unresolved.*alias/i)
  assert.throws(() => inspectSource({ path: '.github/workflows/ci.yml', text: 'jobs:\n  t: &cycle\n    steps:\n      - *cycle\n' }), /cyclic.*alias/i)
})

test('comment policy fails closed on workflow merges and excessive alias expansion', () => {
  const merged = 'jobs:\n  t:\n    steps:\n      - &step\n        run: echo ok # hidden\n      - <<: *step\n'
  assert.throws(() => inspectSource({ path: '.github/workflows/ci.yml', text: merged }), /merge.*expand/i)
  const repeated = 'jobs:\n  t:\n    steps:\n      - &step\n        run: echo ok\n' + '      - *step\n'.repeat(101)
  assert.throws(() => inspectSource({ path: '.github/workflows/ci.yml', text: repeated }), /alias.*limit/i)
})
