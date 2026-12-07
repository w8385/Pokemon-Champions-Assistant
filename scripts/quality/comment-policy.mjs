import { spawnSync } from 'node:child_process'

import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import postcss from 'postcss'
import tokenizeCss from 'postcss/lib/tokenize'
import { parse as parseShell, walk as walkShell, createSourceIndex } from 'sh-syntax/sync'
import { Parser as YAMLParser, parseAllDocuments, isMap, isSeq, isScalar, isAlias } from 'yaml'

const pythonHelper = fileURLToPath(new URL('./checks/check-python-comments.py', import.meta.url))
const htmlHelper = fileURLToPath(new URL('./checks/check-html-comments.py', import.meta.url))
const literalKinds = new Set([
  ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead, ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail,
  ts.SyntaxKind.RegularExpressionLiteral, ts.SyntaxKind.JsxText,
])

function location(text, offset) {
  const prefix = text.slice(0, offset)
  const lines = prefix.split('\n')
  return { line: lines.length, column: lines.at(-1).length + 1 }
}

function javascriptComments(path, text) {
  const kind = path.endsWith('.tsx') ? ts.ScriptKind.TSX : path.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind)
  if (source.parseDiagnostics.length) throw new Error(`${path}: parse failed: ${source.parseDiagnostics[0].messageText}`)
  const data = []
  function visit(node) {
    if (literalKinds.has(node.kind)) data.push([node.getStart(source), node.getEnd()])
    ts.forEachChild(node, visit)
  }
  visit(source)
  data.sort((a, b) => a[0] - b[0])
  const ranges = []
  let end = 0
  for (const [start, stop] of data) {
    if (start > end) ranges.push([end, start])
    end = Math.max(end, stop)
  }
  if (end < text.length) ranges.push([end, text.length])
  const comments = []
  for (const [start, stop] of ranges) {
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, kind === ts.ScriptKind.TSX ? ts.LanguageVariant.JSX : ts.LanguageVariant.Standard, text.slice(start, stop))
    while (true) {
      const token = scanner.scan()
      if (token === ts.SyntaxKind.EndOfFileToken) break
      if (token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia) {
        const offset = start + scanner.getTokenPos()
        comments.push({ start: offset, end: start + scanner.getTextPos(), text: text.slice(offset, start + scanner.getTextPos()) })
      }
    }
  }
  return comments.sort((a, b) => a.start - b.start)
}

function pythonComments(path, text) {
  const result = spawnSync('python3', ['-B', pythonHelper], { input: JSON.stringify({ path, text }), encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`${path}: Python parse failed: ${result.stderr || result.error?.message}`)
  return JSON.parse(result.stdout)
}

function cssComments(path, text) {
  try { postcss.parse(text, { from: path }) } catch (error) { throw new Error(`${path}: CSS parse failed: ${error.message}`, { cause: error }) }
  const tokenizer = tokenizeCss(new postcss.Input(text, { from: path }))
  const comments = []
  while (!tokenizer.endOfFile()) {
    const token = tokenizer.nextToken()
    if (token?.[0] === 'comment') comments.push({ start: token[2], end: token[3] + 1, text: token[1] })
  }
  return comments
}

function htmlComments(path, text) {
  const result = spawnSync('python3', ['-B', htmlHelper], { input: JSON.stringify({ path, text }), encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`${path}: HTML parse failed: ${result.stderr || result.error?.message}`)
  return JSON.parse(result.stdout)
}

function shellComments(path, text) {
  let tree
  try { tree = parseShell(text) } catch (error) { throw new Error(`${path}: Shell parse failed: ${error.message}`, { cause: error }) }
  const toOffset = createSourceIndex(text)
  const comments = []
  walkShell(tree, {
    enter(node) {
      if (node.type !== 'Comment') return
      const start = toOffset(node.start)
      const end = toOffset(node.end)
      comments.push({ start, end, text: text.slice(start, end) })
    },
  })
  return comments.sort((a, b) => a.start - b.start)
}

function yamlComments(path, text) {
  const docs = parseAllDocuments(text, { uniqueKeys: true, keepSourceTokens: true })
  for (const doc of docs) {
    if (doc.errors.length) throw new Error(`${path}: YAML parse failed: ${doc.errors[0].message}`)
  }
  const comments = []
  function tokens(token) {
    if (!token || typeof token !== 'object') return
    if (token.type === 'comment') comments.push({ start: token.offset, end: token.offset + token.source.length, text: token.source })
    for (const [key, child] of Object.entries(token)) {
      if (key === 'source') continue
      if (Array.isArray(child)) child.forEach(tokens)
      else if (child && typeof child === 'object') tokens(child)
    }
  }
  for (const token of new YAMLParser().parse(text)) tokens(token)
  function workflowRuns(doc) {
    let aliasExpansions = 0
    const active = new Set()
    function resolveNode(node) {
      while (isAlias(node)) {
        if (++aliasExpansions > 100) throw new Error(`${path}: workflow alias expansion limit exceeded; expand reused configuration before inspection`)
        node = node.resolve(doc)
        if (!node) throw new Error(`${path}: unresolved workflow alias; define its anchor before use`)
      }
      return node
    }
    function property(node, key) {
      const map = resolveNode(node)
      return isMap(map) ? resolveNode(map.items.find(item => resolveNode(item.key)?.value === key)?.value) : undefined
    }
    function runs(input, scope = '', inheritedShell) {
      const node = resolveNode(input)
      if (!isSeq(node) && !isMap(node)) return
      if (active.has(node)) throw new Error(`${path}: cyclic workflow alias at ${scope}; expand the cyclic configuration`)
      active.add(node)
      try {
        if (isSeq(node)) {
          node.items.forEach((child, index) => runs(child, `${scope}[${index}]`, inheritedShell))
          return
        }
        const defaultShell = property(property(property(node, 'defaults'), 'run'), 'shell') ?? inheritedShell
        const step = /(?:^|\.)steps\[\d+\]$/.test(scope)
        for (const pair of node.items) {
          const keyNode = resolveNode(pair.key)
          const key = String(keyNode?.value ?? '')
          if (key === '<<' || key === 'Symbol(<<)' || keyNode?.tag === 'tag:yaml.org,2002:merge') {
            throw new Error(`${path}: workflow merge keys are unsupported; expand merged steps and defaults before inspection`)
          }
          const value = resolveNode(pair.value)
          const pathToNode = scope ? `${scope}.${key}` : key
          if (step && key === 'run' && isScalar(value) && typeof value.value === 'string') {
            const shellNode = property(node, 'shell') ?? defaultShell
            if (shellNode && (!isScalar(shellNode) || !/^(?:bash|sh)(?:\s|$)/.test(String(shellNode.value)))) {
              throw new Error(`${path}: unsupported shell for executable ${pathToNode}; externalize into governed source`)
            }
            for (const comment of shellComments(`${path}:${pathToNode}`, value.value)) {
              const line = location(value.value, comment.start).line
              comments.push({ start: value.range[0], end: value.range[0], text: comment.text, context: `executable ${pathToNode} scalar line ${line} (value-relative)` })
            }
          } else if (step && key === 'run' && value != null) {
            throw new Error(`${path}: executable ${pathToNode} must be a shell string`)
          }
          runs(value, pathToNode, defaultShell)
        }
      } finally {
        active.delete(node)
      }
    }
    runs(doc.contents)
  }
  if (path.startsWith('.github/workflows/')) for (const doc of docs) workflowRuns(doc)
  return comments.sort((a, b) => a.start - b.start)
}

export function commentSpans({ path, text }) {
  if (/\.(?:ts|tsx|js|mjs)$/.test(path)) return javascriptComments(path, text)
  if (path.endsWith('.py')) return pythonComments(path, text)
  if (path.endsWith('.css')) return cssComments(path, text)
  if (path.endsWith('.html')) return htmlComments(path, text)
  if (/\.(?:yml|yaml)$/.test(path)) return yamlComments(path, text)
  if (path.endsWith('.sh') || path === '.githooks/pre-commit') return shellComments(path, text)
  throw new Error(`${path}: unsupported code extension; add a syntax-aware comment parser`)
}

export function inspectSource({ path, text }) {
  return commentSpans({ path, text }).flatMap(comment => {
    const hashComment = path.endsWith('.py') || /\.(?:yml|yaml|sh)$/.test(path) || path === '.githooks/pre-commit'
    const interpreterDirective = path.endsWith('.py') || path.endsWith('.sh') || path === '.githooks/pre-commit'
    if (interpreterDirective && comment.start === 0 && /^#![^\n]*$/.test(comment.text)) return []
    const marker = hashComment ? /^# keep: (.+)$/ : path.endsWith('.css') ? /^\/\* keep: (.+) \*\/$/ : path.endsWith('.html') ? /^<!-- keep: (.+) -->$/ : /^\/\/ keep: (.+)$/
    const match = marker.exec(comment.text)
    if (match && match[1].trim()) return []
    return [{ path, ...location(text, comment.start), kind: 'comment', text: comment.text, reason: `${comment.context ? `${comment.context}: ` : ''}Remove explanation; express intent in names/code/tests. Only a reviewed one-line keep marker for a concrete external constraint is permitted.` }]
  })
}
