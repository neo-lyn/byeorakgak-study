import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { createLocalJWKSet, jwtVerify } from 'jose'
import { StudyError } from '../core/study-error.ts'
import type { StudyModel } from '../core/model.ts'

const issuer = 'https://auth.openai.com'
const resource = 'https://api.openai.com/v1'
const random = () => randomBytes(32).toString('base64url')
const digest = (s: string) => createHash('sha256').update(s).digest('base64url')
const denied = () => new StudyError('ChatGPT 연결을 확인하고 다시 로그인해 주세요.')
const incomplete = () =>
  new StudyError('ChatGPT 응답이 완료되지 않았어요. 자동으로 다시 요청하지 않아요.')
const limited = () =>
  new StudyError('ChatGPT 사용 한도를 확인해 주세요. 자동으로 다시 요청하지 않아요.')
type Transport = (url: string, options: RequestInit) => Promise<Response>
type Profile = { host: string; client?: string; subject?: string }

function readProfile(file: string): Profile | undefined {
  if (!statSync(file, { throwIfNoEntry: false })) return
  const text = readFileSync(file, 'utf8')
  try {
    const profile = JSON.parse(text)
    if (
      typeof profile?.host !== 'string' ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(profile.host)
    )
      return
    const { client, subject } = profile
    if (client === undefined && subject === undefined) return profile
    if (
      typeof client === 'string' &&
      client.trim() &&
      client !== 'dynamic_agent_client' &&
      typeof subject === 'string' &&
      /^[\w-]{43}$/.test(subject)
    )
      return profile
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  return undefined
}

type Flow = {
  session: string
  state: string
  nonce: string
  verifier: string
  callback: string
  until: number
  phase: 'login' | 'checking' | 'error' | 'ready'
  access?: string
  models?: { slug: string; label: string }[]
  message?: string
}
async function output(response: Response) {
  if (response.status === 429) throw limited()
  if (
    !response.ok ||
    !response.body ||
    !response.headers.get('content-type')?.startsWith('text/event-stream')
  )
    throw incomplete()
  const stream = response.body.pipeThrough(new TextDecoderStream())
  let pending = '',
    text = '',
    size = 0
  for await (const chunk of stream) {
    size += chunk.length
    if (size > 4_000_000) throw incomplete()
    pending += chunk
    let lineEnd
    while ((lineEnd = pending.indexOf('\n')) !== -1) {
      const line = pending.slice(0, lineEnd).trim()
      pending = pending.slice(lineEnd + 1)
      if (!line.startsWith('data:')) continue
      const event = JSON.parse(line.slice(5))
      if (event.type === 'response.output_text.delta' && typeof event.delta === 'string')
        text += event.delta
      if (event.type === 'response.completed' && text) return JSON.parse(text)
      if (
        ['response.failed', 'response.incomplete', 'error', 'response.refusal.delta'].includes(
          event.type,
        )
      )
        throw incomplete()
    }
  }
  throw incomplete()
}

// A server-local, single-use authorization. Never adopt ambient API keys or a CLI login.
export class ChatGPT {
  #file: string | undefined
  #send: Transport
  #flow: Flow | undefined
  #timer: ReturnType<typeof setTimeout> | undefined
  #profile: Profile | undefined
  constructor(file?: string, send: Transport = fetch) {
    this.#file = file
    this.#send = send
  }
  #save(profile: Profile) {
    if (this.#file) {
      const tmp = this.#file + '.' + randomUUID() + '.tmp'
      const data = JSON.stringify(profile)
      writeFileSync(tmp, data, { mode: 0o600, flag: 'wx' })
      try {
        renameSync(tmp, this.#file)
      } catch (error) {
        rmSync(tmp, { force: true })
        throw error
      }
      if (readFileSync(this.#file, 'utf8') !== data) throw denied()
    }
    this.#profile = profile
  }
  #clear() {
    clearTimeout(this.#timer)
    this.#flow = undefined
  }
  close() {
    this.#clear()
  }
  cancel(session: string) {
    if (this.#flow?.session === session) this.#clear()
  }
  begin(callback: string) {
    if (!this.#profile && this.#file) this.#profile = readProfile(this.#file)
    if (!this.#profile) this.#save({ host: randomUUID() })
    const profile = this.#profile!
    const flow: Flow = {
      session: random(),
      phase: 'login',
      state: random(),
      nonce: random(),
      verifier: random(),
      callback,
      until: Date.now() + 300000,
    }
    const query = new URLSearchParams({
      client_id: profile.client ?? 'dynamic_agent_client',
      ...(!profile.client ? { agent_name_hint: '벼락각' } : {}),
      ext_agent_host_id: profile.host,
      redirect_uri: callback,
      response_type: 'code',
      scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
      resource,
      state: flow.state,
      nonce: flow.nonce,
      code_challenge_method: 'S256',
      code_challenge: digest(flow.verifier),
    })
    this.#clear()
    this.#flow = flow
    this.#timer = setTimeout(() => this.cancel(flow.session), 300000).unref()
    return { session: flow.session, url: issuer + '/api/accounts/authorize?' + query }
  }
  status(session: string) {
    const f = this.#flow
    if (!f || f.session !== session || f.until <= Date.now())
      return { state: 'error', message: '연결이 만료됐어요. 다시 로그인해 주세요.' }
    if (f.phase === 'ready') return { state: 'ready', models: f.models }
    if (f.phase === 'error') return { state: 'error', message: f.message }
    return { state: 'pending' }
  }
  async callback(params: URLSearchParams) {
    const f = this.#flow
    if (
      !f ||
      f.phase !== 'login' ||
      f.until <= Date.now() ||
      params.getAll('state').length !== 1 ||
      params.get('state') !== f.state
    )
      return false
    f.phase = 'checking'
    try {
      const profile = this.#profile!
      const client = params.get('client_id') ?? profile.client
      const code = params.get('code')
      if (
        params.has('error') ||
        !code ||
        params.getAll('code').length !== 1 ||
        params.getAll('client_id').length > 1 ||
        !client ||
        client === 'dynamic_agent_client' ||
        (profile.client && client !== profile.client)
      )
        throw denied()
      const get = async (url: string, options: RequestInit = {}) => {
        if (f !== this.#flow || Date.now() >= f.until) throw denied()
        const response = await this.#send(url, {
          ...options,
          signal: AbortSignal.timeout(15000),
          redirect: 'error',
        })
        if (!response.ok) throw response.status === 429 ? limited() : denied()
        return response.json()
      }
      const token = await get(issuer + '/api/accounts/oauth/token', {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          client_id: client,
          redirect_uri: f.callback,
          resource,
          code_verifier: f.verifier,
        }),
      })
      const scopes = new Set(String(token.scope).split(/\s+/))
      if (
        !scopes.has('chatgpt.tokens.use.direct') ||
        !scopes.has('resource.invoke') ||
        typeof token.access_token !== 'string' ||
        !token.access_token
      )
        throw new StudyError('ChatGPT 플랜 사용 권한이 없어요. 로컬 AI를 계속 쓸 수 있어요.')
      const keys = createLocalJWKSet(await get(issuer + '/.well-known/jwks.json'))
      const { payload } = await jwtVerify(token.id_token, keys, {
        issuer,
        audience: client,
        algorithms: ['RS256'],
        requiredClaims: ['sub', 'exp', 'iat', 'nonce'],
      })
      if (
        payload.nonce !== f.nonce ||
        !payload.sub ||
        payload.iat! > Date.now() / 1000 + 5 ||
        (payload.azp && payload.azp !== client) ||
        (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== client)
      )
        throw denied()
      if (f !== this.#flow || Date.now() >= f.until) throw denied()
      const subject = digest(profile.host + payload.sub)
      if (profile.subject && profile.subject !== subject) {
        if (this.#file) {
          rmSync(this.#file, { force: true })
          if (statSync(this.#file, { throwIfNoEntry: false })) throw denied()
        }
        this.#profile = undefined
        throw new StudyError(
          '전에 연결한 계정과 달라요. 이 계정으로 쓰려면 한 번 더 로그인해 주세요.',
        )
      }
      this.#save({ host: profile.host, client, subject })
      const catalog = await get(resource + '/models', {
        headers: { Authorization: 'Bearer ' + token.access_token },
      })
      const models: { slug: string; label: string }[] = []
      for (const row of catalog.models) {
        if (
          row.visibility === 'list' &&
          typeof row.slug === 'string' &&
          /^[\w.-]{1,100}$/.test(row.slug) &&
          typeof row.display_name === 'string'
        )
          models.push({ slug: row.slug, label: row.display_name })
      }
      if (!models.length || this.#flow !== f || Date.now() >= f.until) throw denied()
      f.models = models
      f.access = token.access_token
      f.phase = 'ready'
      return true
    } catch (e) {
      f.phase = 'error'
      f.message =
        e instanceof StudyError
          ? e.message
          : 'ChatGPT 연결을 완료하지 못했어요. 입력한 자료는 그대로예요.'
      return false
    }
  }
  take(session: string, slug: string, budget: number): StudyModel
  take<T>(session: string, slug: string, budget: number, launch: (model: StudyModel) => T): T
  take<T>(session: string, slug: string, budget: number, launch?: (model: StudyModel) => T) {
    const f = this.#flow
    if (
      !f ||
      f.session !== session ||
      f.phase !== 'ready' ||
      Date.now() >= f.until ||
      !f.access ||
      !f.models?.some((m) => m.slug === slug)
    )
      throw denied()
    let access: string | undefined
    const send = this.#send
    const model: StudyModel = {
      name: 'chatgpt-' + slug,
      async generate(request, signal) {
        // The first generation can start inside the synchronous launch callback.
        if (!access) await Promise.resolve()
        if (
          !access ||
          !['teach', 'solve', 'verify', 'generate'].includes(request.stage) ||
          budget-- <= 0
        )
          throw denied()
        signal?.throwIfAborted()
        const timeout = AbortSignal.timeout(120000)
        try {
          const response = await send(resource + '/responses', {
            method: 'POST',
            redirect: 'error',
            signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
            headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: slug,
              store: false,
              stream: true,
              instructions: request.system,
              input: [{ role: 'user', content: JSON.stringify(request.data) }],
              text: {
                format: {
                  type: 'json_schema',
                  name: request.stage,
                  strict: true,
                  schema: request.schema,
                },
              },
            }),
          })
          if (response.status === 401 || response.status === 403) throw denied()
          return await output(response)
        } catch (e) {
          budget = 0
          throw e instanceof StudyError ? e : incomplete()
        }
      },
    }
    f.phase = 'checking'
    try {
      const result = launch ? launch(model) : model
      access = f.access
      this.#clear()
      return result
    } catch (error) {
      f.phase = 'ready'
      throw error
    }
  }
}
