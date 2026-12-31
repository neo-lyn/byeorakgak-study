import { Worker } from 'node:worker_threads'
import { StudyError } from '../core/study-error.ts'

export const maxPdfBytes = 30 * 1024 * 1024

export async function extractPdf(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<{ pages: string[] }> {
  signal?.throwIfAborted()
  if (bytes.byteLength > maxPdfBytes) throw new StudyError('PDF를 30 MiB 이하로 나눠 주세요.')
  const data = new Uint8Array(bytes)
  const worker = new Worker(new URL('./pdf-worker.ts', import.meta.url), {
    workerData: data,
    transferList: [data.buffer],
    resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
  })
  const { promise, resolve, reject } = Promise.withResolvers<{ pages: string[] }>()
  const abort = () => reject(signal!.reason)
  const timer = setTimeout(
    () =>
      reject(new StudyError('PDF를 읽는 데 60초가 넘게 걸렸어요. 파일을 나눠서 다시 넣어 주세요.')),
    60000,
  )
  signal?.addEventListener('abort', abort, { once: true })
  const failed = () =>
    reject(new StudyError('PDF를 읽지 못했어요. 파일을 나눠서 다시 넣어 주세요.'))
  worker.once('error', failed)
  worker.once('exit', failed)
  worker.once('message', (result: { pages: string[] } | { error: string }) => {
    if ('error' in result) reject(new StudyError(result.error))
    else resolve(result)
  })
  try {
    return await promise
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    await worker.terminate()
  }
}
