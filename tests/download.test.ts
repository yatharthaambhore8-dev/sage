// Checks the big voice download against a small local server: progress, resume and damage.
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'

vi.mock('electron', () => ({ app: {} }))
const { download } = await import('../src/main/voice/install')

const data = randomBytes(3_000_000)
const sha256 = createHash('sha256').update(data).digest('hex')
const ranges: (string | undefined)[] = []
let cutFirst = false
let server: Server
let url = ''

beforeAll(async () => {
  server = createServer((req, res) => {
    const { range } = req.headers
    ranges.push(range)
    const from = range ? Number(/\d+/.exec(range)![0]) : 0
    const part = data.subarray(from)
    res.writeHead(range ? 206 : 200, { 'content-length': part.length })
    if (cutFirst) {
      // The connection breaks half way, like bad Wi-Fi.
      cutFirst = false
      res.write(part.subarray(0, 1_000_000), () => setTimeout(() => res.destroy(), 100))
    } else res.end(part)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
})
afterAll(() => void server.close())

const place = (): string => join(mkdtempSync(join(tmpdir(), 'sage-dl-')), 'model.bin')
const model = () => ({ path: 'x', url, size: data.length, sha256 })
const never = new AbortController().signal

test('continues after the connection breaks', async () => {
  cutFirst = true
  ranges.length = 0
  const target = place()
  let last = 0
  await download(model(), target, never, (done) => (last = done))
  expect(readFileSync(target).equals(data)).toBe(true)
  expect(last).toBe(data.length)
  expect(ranges[0]).toBeUndefined()
  expect(ranges[1]).toMatch(/^bytes=\d{3,}-$/)
})

test('continues a half-finished file from an earlier run', async () => {
  ranges.length = 0
  const target = place()
  writeFileSync(`${target}.part`, data.subarray(0, 2_000_000))
  await download(model(), target, never, () => undefined)
  expect(ranges).toEqual(['bytes=2000000-'])
  expect(statSync(target).size).toBe(data.length)
})

test('a damaged file is thrown away and downloaded again', async () => {
  ranges.length = 0
  const target = place()
  writeFileSync(`${target}.part`, Buffer.alloc(data.length))
  await download(model(), target, never, () => undefined)
  expect(ranges).toEqual([undefined])
  expect(readFileSync(target).equals(data)).toBe(true)
})

test('pause stops it', async () => {
  const stop = new AbortController()
  stop.abort()
  await expect(download(model(), place(), stop.signal, () => undefined)).rejects.toThrow()
})
