// src/lib/recipeImport/ai.ts
//
// Asks an AI model for JSON, behind one interface. Which AI does the work is
// configuration: each provider is on when its env var is set, and they're
// tried in RECIPE_AI_ORDER until one succeeds. See DEVELOPMENT.md.
import { ImportError } from './errors.ts'

export interface AiRequest {
  name: string
  instructions: string
  text: string
  /** JSON schema the reply has to follow. */
  schema: object
}

export type AiLog = (err: unknown, message: string) => void

/** Sends the request to a model and returns its (unvalidated) JSON reply. */
type Provider = (request: AiRequest) => Promise<unknown>

const OLLAMA_TIMEOUT_MS = 180_000
const MISTRAL_TIMEOUT_MS = 60_000

async function askOllama({ instructions, text, schema }: AiRequest): Promise<unknown> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  // Service token for Cloudflare Access, which guards the tunnel to Ollama.
  if (process.env.CF_ACCESS_CLIENT_ID && process.env.CF_ACCESS_CLIENT_SECRET) {
    headers['CF-Access-Client-Id'] = process.env.CF_ACCESS_CLIENT_ID
    headers['CF-Access-Client-Secret'] = process.env.CF_ACCESS_CLIENT_SECRET
  }

  const response = await fetch(new URL('/api/chat', process.env.OLLAMA_URL), {
    method: 'POST',
    headers,
    // Without a valid token Access redirects to its login page.
    redirect: 'error',
    signal: AbortSignal.timeout(OLLAMA_TIMEOUT_MS),
    body: JSON.stringify({
      model: process.env.OLLAMA_MODEL || 'ministral-3:8b',
      // Streamed because Cloudflare drops requests that stay silent for 100s.
      stream: true,
      format: schema,
      options: { temperature: 0, num_ctx: 12288 },
      messages: [
        { role: 'system', content: instructions },
        { role: 'user', content: text },
      ],
    }),
  })
  if (!response.ok || !response.body) throw new Error(`Ollama responded with ${response.status}`)

  const decoder = new TextDecoder()
  let buffered = ''
  let content = ''
  let finished = false
  const readLine = (line: string) => {
    if (!line.trim()) return
    const event = JSON.parse(line) as { error?: string; done?: boolean; done_reason?: string; message?: { content?: string } }
    if (event.error) throw new Error(`Ollama: ${event.error}`)
    content += event.message?.content ?? ''
    if (event.done) finished = event.done_reason !== 'length'
  }
  for await (const chunk of response.body) {
    buffered += decoder.decode(chunk, { stream: true })
    const lines = buffered.split('\n')
    buffered = lines.pop()!
    lines.forEach(readLine)
  }
  readLine(buffered)
  if (!finished) throw new Error('Ollama stopped before finishing its reply')
  return JSON.parse(content)
}

async function askMistral({ name, instructions, text, schema }: AiRequest): Promise<unknown> {
  const model = process.env.MISTRAL_MODEL || 'mistral-small-latest'
  const response = await fetch(new URL('/v1/chat/completions', process.env.MISTRAL_URL || 'https://api.mistral.ai'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.MISTRAL_API_KEY}` },
    signal: AbortSignal.timeout(MISTRAL_TIMEOUT_MS),
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 8000,
      // Copying a recipe out doesn't need any. Models without the option may refuse it.
      ...(model.startsWith('mistral-small') && { reasoning_effort: 'none' }),
      response_format: { type: 'json_schema', json_schema: { name, schema, strict: true } },
      messages: [
        { role: 'system', content: instructions },
        { role: 'user', content: text },
      ],
    }),
  })
  if (!response.ok) throw new Error(`Mistral responded with ${response.status}: ${(await response.text()).slice(0, 300)}`)

  const reply = await response.json() as {
    choices?: { finish_reason?: string; message?: { content?: string | { type: string; text?: string }[] | null } }[]
  }
  const choice = reply.choices?.[0]
  if (choice?.finish_reason !== 'stop') throw new Error(`Mistral stopped with ${choice?.finish_reason}`)
  // Models that reason first reply in chunks, with the answer in the text ones.
  const content = choice.message?.content ?? ''
  return JSON.parse(typeof content === 'string' ? content
    : content.map((chunk) => (chunk.type === 'text' ? chunk.text ?? '' : '')).join(''))
}

const PROVIDERS: Record<string, { enabled: () => boolean; ask: Provider }> = {
  ollama: { enabled: () => Boolean(process.env.OLLAMA_URL), ask: askOllama },
  mistral: { enabled: () => Boolean(process.env.MISTRAL_API_KEY), ask: askMistral },
}

function enabledProviders(): string[] {
  const order = (process.env.RECIPE_AI_ORDER || 'ollama,mistral').split(',').map((name) => name.trim())
  return order.filter((name) => PROVIDERS[name]?.enabled())
}

export const isAiEnabled = () => enabledProviders().length > 0

/** Tries each provider until one gives a reply that `read` accepts. */
export async function askAi<T>(request: AiRequest, read: (reply: unknown) => T, log: AiLog): Promise<T> {
  let rejected: ImportError | null = null
  for (const name of enabledProviders()) {
    try {
      return read(await PROVIDERS[name]!.ask(request))
    } catch (err) {
      // A second opinion is worth having here too: a small model can miss a recipe.
      if (err instanceof ImportError) rejected = err
      log(err, `Asking ${name} for the ${request.name} failed`)
    }
  }
  throw rejected ?? new ImportError("The recipe reader isn't available right now. Try again later, or fill in the form by hand.")
}
