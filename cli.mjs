import { openSync, readSync, closeSync } from 'node:fs'
import { solve, csv } from './core.mjs'
import demo from './demo.mjs'
function read(file) {
  const fd = file === '-' || file === '/dev/stdin' ? 0 : openSync(file, 'r'),
    buf = Buffer.alloc(65537)
  let length = 0
  try {
    while (length < buf.length) {
      const count = readSync(fd, buf, length, buf.length - length)
      if (!count) break
      length += count
    }
    if (length > 65536) throw Error('64 KiB')
    return buf.subarray(0, length)
  } finally {
    if (fd !== 0) closeSync(fd)
  }
}
try {
  const [file, format, ...extra] = process.argv.slice(2)
  if (!file || extra.length || (format && format !== '--csv'))
    throw Error('node cli.mjs demo|input.json [--csv]')
  const x =
    file === 'demo' ? demo : JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(read(file)))
  const r = solve(x)
  process.stdout.write(format ? csv(r) : JSON.stringify(r, null, 2) + '\n')
} catch (e) {
  console.error(e instanceof SyntaxError ? 'Invalid JSON' : e.message)
  process.exitCode = 1
}
