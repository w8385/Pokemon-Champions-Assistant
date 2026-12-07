import { run } from 'node:test'

export async function collectTests(files, budget = 300_000) {
  const events = []
  const active = new Set()
  const controller = new AbortController()
  const deadline = setTimeout(() => {
    process.stderr.write(`Test run exceeded whole-run ${budget}ms budget; active files: ${[...active].join(', ') || 'none reported'}\n`)
    controller.abort()
  }, budget)
  try {
    for await (const event of run({ concurrency: true, isolation: 'process', files, timeout: budget, signal: controller.signal })) {
      events.push(event)
      if (event.type === 'test:dequeue' && event.data.nesting === 0 && event.data.name === event.data.file && files.includes(event.data.file)) active.add(event.data.file)
      if (event.type === 'test:complete' && event.data.nesting === 0 && event.data.name === event.data.file && files.includes(event.data.file)) active.delete(event.data.file)
      if (event.type === 'test:stderr') process.stderr.write(event.data.message)
      if (event.type === 'test:fail') process.stderr.write(`FAIL ${event.data.file || ''} ${event.data.name}: ${event.data.details?.error?.message || 'unknown error'}\n`)
    }
  } finally {
    clearTimeout(deadline)
  }
  return events
}
