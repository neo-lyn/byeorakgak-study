import { extractPdf, maxPdfBytes } from '../../adapters/pdf.ts'
import type { OllamaCloud } from '../../adapters/ollama-cloud.ts'
import { ChatGPT } from '../../adapters/chatgpt.ts'
import { LocalAI } from '../../adapters/local-ai.ts'
import { ImportService } from './imports.ts'
import type { StudyModel } from '../../core/model.ts'
import { createServer, type IncomingMessage } from 'node:http'
import { once } from 'node:events'
import type { StudyStore } from '../../adapters/study-store.ts'
import { StudyError } from '../../core/study-error.ts'
import { readFile } from 'node:fs/promises'
import { commands } from './commands.ts'
import { BadInput } from './input.ts'

// 브라우저가 연결 전에 거절하는 포트. Windows는 포트 0에 이 번호를 줄 수 있다.
export const blockedPorts = new Set([
  1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
  6679, 6697, 10080,
])
const webFiles = new Map<string, readonly [string, string]>([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/main.css', ['main.css', 'text/css; charset=utf-8']],
  ['/main.js', ['main.js', 'text/javascript; charset=utf-8']],
  ['/LICENSE', ['LICENSE', 'text/plain; charset=utf-8']],
  ['/THIRD_PARTY_NOTICES.md', ['THIRD_PARTY_NOTICES.md', 'text/plain; charset=utf-8']],
])

function asset(url: string): readonly [string, string] | undefined {
  if (/^\/fonts\/[a-zA-Z0-9._-]+\.woff2?$/.test(url))
    return [url.slice(1), url.endsWith('2') ? 'font/woff2' : 'font/woff']
  return webFiles.get(url)
}

async function readBody(req: IncomingMessage, maxBytes: number) {
  if (Number(req.headers['content-length']) > maxBytes) {
    req.resume()
    return undefined
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > maxBytes) {
      req.resume()
      return undefined
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function parseJson(bytes: Buffer): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new BadInput()
  }
}

export async function serve(
  store: StudyStore,
  port: number,
  model?: StudyModel | LocalAI,
  plan = new ChatGPT(),
  cloud?: OllamaCloud,
) {
  const local = model instanceof LocalAI ? model : new LocalAI(model ? { fallback: model } : {})
  let tail = Promise.resolve()
  function currentModel(): StudyModel | undefined {
    const selected = local.model
    if (!selected) return undefined
    return {
      name: selected.name,
      generate(request, signal) {
        const task = tail.then(() => {
          signal?.throwIfAborted()
          return selected.generate(request, signal)
        })
        tail = task.then(
          () => {},
          () => {},
        )
        return task
      },
    }
  }
  const imports = new ImportService(store, currentModel)
  const stop = new AbortController()
  const feedback = new Set<Promise<void>>()
  function startFeedback(
    id: string,
    retry: boolean,
    approved?: { concept: string; model: StudyModel },
  ) {
    if (stop.signal.aborted) return
    const task = store
      .prepareRevisions(id, approved?.model ?? currentModel(), {
        retry,
        signal: stop.signal,
        ...(approved ? { concept: approved.concept } : {}),
      })
      .catch(() => {
        console.warn('교재 보강을 중단했습니다. 저장 상태를 확인하세요.')
      })
      .finally(() => feedback.delete(task))
    feedback.add(task)
  }
  let extracting = false
  let authority = ''
  const server = createServer(async (req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    )
    const send = (code: number, body: unknown) => {
      res.statusCode = code
      res.end(JSON.stringify(body))
    }
    let action = 'unknown'
    try {
      if (!authority || req.headers.host !== authority)
        return send(403, { error: '로컬 주소를 확인하세요.' })
      if (
        req.method === 'GET' &&
        (req.url?.startsWith('/auth/callback?') || req.url === '/auth/finished')
      ) {
        if (req.url === '/auth/finished') {
          res.setHeader('Content-Type', 'text/plain; charset=utf-8')
          return res.end('이 창을 닫고 벼락각에서 연결 결과를 확인하세요.')
        }
        action = 'callback'
        await plan.callback(new URL(req.url, 'http://' + authority).searchParams)
        res.writeHead(303, { Location: '/auth/finished' })
        return res.end()
      }
      if (!req.url?.startsWith('/api/')) {
        const file = asset(req.url ?? '')
        if (!file || req.method !== 'GET') return send(404, { error: '페이지를 찾지 못했습니다.' })
        try {
          const bytes = await readFile(new URL('../../dist/' + file[0], import.meta.url))
          res.setHeader(
            'Content-Security-Policy',
            "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; font-src 'self'; img-src 'self' data:; form-action 'none'",
          )
          res.setHeader('Content-Type', file[1])
          return res.end(bytes)
        } catch {
          return send(404, { error: '화면 파일을 찾지 못했습니다. npm start로 다시 시작하세요.' })
        }
      }
      if (req.method !== 'POST') return send(405, { error: '요청 방식을 확인하세요.' })
      if (req.headers.origin !== 'http://' + authority || req.headers['x-study-client'] !== 'local')
        return send(403, { error: '앱에서 다시 시도하세요.' })
      const type = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase()
      if (req.url === '/api/pdf') {
        action = 'pdf'
        if (type !== 'application/pdf') return send(415, { error: 'PDF 파일을 넣어 주세요.' })
        if (extracting)
          return send(409, { error: '다른 PDF를 읽고 있어요. 잠시 뒤 다시 넣어 주세요.' })
        extracting = true
        const cancel = new AbortController()
        res.once('close', () => cancel.abort())
        try {
          const bytes = await readBody(req, maxPdfBytes)
          if (!bytes) return send(413, { error: 'PDF를 30 MiB 이하로 나눠 주세요.' })
          return send(200, await extractPdf(bytes, AbortSignal.any([stop.signal, cancel.signal])))
        } finally {
          extracting = false
        }
      }
      if (type !== 'application/json') return send(415, { error: 'JSON 형식이 필요합니다.' })
      const name = req.url.slice('/api/'.length)
      const command = Object.hasOwn(commands, name)
        ? commands[name as keyof typeof commands]
        : undefined
      if (command) action = name
      // 바로 만드는 교재에는 문제 100개와 보기 최대 500개, 해설 100개가 들어갈 수 있다.
      const maxBytes =
        name === 'importDirect'
          ? 5 * 1024 * 1024
          : ['import', 'planImport', 'cloudImport', 'estimate'].includes(name)
            ? 512 * 1024
            : 64 * 1024
      const bytes = await readBody(req, maxBytes)
      if (!bytes) return send(413, { error: '요청 크기를 줄여 주세요.' })
      const data = parseJson(bytes)
      if (!command) return send(404, { error: '지원하지 않는 작업입니다.' })
      const cancel = new AbortController()
      if (name === 'generateReview') res.once('close', () => cancel.abort())
      const result = await command(
        {
          store,
          imports,
          local,
          plan,
          cloud,
          callback: 'http://' + authority + '/auth/callback',
          startFeedback,
          currentModel,
          signal:
            name === 'generateReview' ? AbortSignal.any([stop.signal, cancel.signal]) : stop.signal,
        },
        data,
      )
      send(200, result)
    } catch (error) {
      if (error instanceof BadInput) return send(400, { error: '요청 내용을 확인하세요.' })
      if (error instanceof StudyError) return send(409, { error: error.message })
      if (stop.signal.aborted || res.destroyed) return
      const kind =
        error instanceof Error ? Object.getPrototypeOf(error)?.constructor?.name : 'Unknown'
      console.error(
        action +
          ' ' +
          (typeof kind === 'string' && /^[A-Za-z_$][\w$]*$/.test(kind) ? kind : 'Error'),
      )
      send(500, { error: '처리 결과를 확인하지 못했습니다. 저장 상태를 다시 확인하세요.' })
    }
  })
  // 자동 배정 시 차단 포트가 연달아 나와도 다음 후보까지 확인한다.
  const attempts = port === 0 ? blockedPorts.size + 1 : 1
  for (let attempt = 0; attempt < attempts; attempt++) {
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (address && typeof address !== 'string' && !blockedPorts.has(address.port)) {
      authority = '127.0.0.1:' + address.port
      break
    }
    server.close()
    await once(server, 'close')
  }
  if (!authority)
    throw new StudyError('브라우저가 막는 포트예요. BG_PORT에 다른 번호를 넣어 주세요.')
  return {
    url: 'http://' + authority,
    async close() {
      server.close()
      server.closeAllConnections()
      stop.abort()
      plan.close()
      await Promise.all([once(server, 'close'), imports.close(), ...feedback])
    },
  }
}
