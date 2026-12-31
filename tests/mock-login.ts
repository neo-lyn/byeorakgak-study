import { generateKeyPair, SignJWT, exportJWK } from 'jose'
import { ChatGPT } from '../adapters/chatgpt.ts'
import { fixtureModel } from './import-fixture.ts'
export async function mockLogin(fail = '', file?: string, subject = 'synthetic') {
  const { privateKey, publicKey } = await generateKeyPair('RS256')
  const calls: { url: string; body: string }[] = []
  let query: URLSearchParams
  const app = new ChatGPT(file, async (url, options) => {
    const body = String(options.body ?? '')
    calls.push({ url, body })
    if (options.redirect !== 'error') throw Error()
    if (url.endsWith('/oauth/token')) {
      const signed = await new SignJWT({ nonce: fail === 'nonce' ? 'invalid' : query.get('nonce') })
        .setProtectedHeader({ alg: 'RS256', kid: 'test' })
        .setIssuer(fail === 'issuer' ? 'other' : 'https://auth.openai.com')
        .setAudience(fail === 'audience' ? 'bad' : 'oaiapp_testing')
        .setExpirationTime(fail === 'expired' ? 10 : '5m')
        .setSubject(subject)
        .setIssuedAt()
        .sign(privateKey)
      return Response.json({
        access_token: 'access-secret',
        id_token: fail === 'signature' ? signed + 'a' : signed,
        expires_in: 3600,
        scope:
          fail === 'scope'
            ? 'openid'
            : 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
      })
    }
    if (url.endsWith('/jwks.json'))
      return Response.json({
        keys: [{ ...(await exportJWK(publicKey)), kid: 'test', alg: 'RS256' }],
      })
    if (new Headers(options.headers).get('authorization') !== 'Bearer access-secret') throw Error()
    if (url.endsWith('/models'))
      return Response.json({
        models: [{ slug: 'gpt-test', display_name: 'GPT Test', visibility: 'list' }],
      })
    if (!url.endsWith('/responses')) throw Error()
    if (fail === 'limit') return new Response('', { status: 429 })
    const input = JSON.parse(body)
    const output =
      fail === 'fixture'
        ? await fixtureModel().generate({
            stage: input.text.format.name,
            system: '',
            schema: input.text.format.schema,
            data: JSON.parse(input.input[0].content),
          })
        : { ok: 'yes' }
    const events = [{ type: 'response.output_text.delta', delta: JSON.stringify(output) }]
    if (fail !== 'truncated')
      events.push({ type: fail === 'failed' ? 'response.failed' : 'response.completed', delta: '' })
    return new Response(events.map((e) => 'data: ' + JSON.stringify(e) + '\r\n\r\n').join(''), {
      headers: { 'content-type': 'text/event-stream' },
    })
  })
  function begin(callback: string) {
    const start = app.begin(callback)
    query = new URL(start.url).searchParams
    return start
  }
  const finish = async (state?: string) => {
    await app.callback(
      new URLSearchParams({
        state: state ?? query.get('state')!,
        client_id: 'oaiapp_testing',
        code: 'code',
        ...(fail === 'denied' ? { error: 'access_denied' } : {}),
      }),
    )
  }
  return {
    app,
    begin,
    finish,
    calls,
    authorize: (q: URLSearchParams) => {
      query = q
    },
  }
}
