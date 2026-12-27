// src/lib/recipeImport/ai.ts
//
// Asks an AI model for JSON, behind one interface. Which AI does the work is
// configuration: each provider is on when its env var is set, and they're
// tried in RECIPE_AI_ORDER until one succeeds. See DEVELOPMENT.md.
import type { AiCall } from '../../../../shared/recipe.ts'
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
const MISTRAL_TIMEOUT_MS = 120_000

async function askOllama({ instructions, text, schema }: AiRequest): Promise<unknown> {
  const response = await fetch(new URL('/api/chat', process.env.OLLAMA_URL), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(OLLAMA_TIMEOUT_MS),
    body: JSON.stringify({
      model: process.env.OLLAMA_MODEL || 'ministral-3:8b',
      stream: false,
      format: schema,
      options: { temperature: 0, num_ctx: 12288 },
      messages: [
        { role: 'system', content: instructions },
        { role: 'user', content: text },
      ],
    }),
  })
  if (!response.ok) throw new Error(`Ollama responded with ${response.status}: ${(await response.text()).slice(0, 300)}`)

  const reply = await response.json() as { done_reason?: string; message?: { content?: string } }
  if (reply.done_reason !== 'stop') throw new Error(`Ollama stopped with ${reply.done_reason}`)
  return JSON.parse(reply.message?.content ?? '')
}

async function askMistral({ name, instructions, text, schema }: AiRequest): Promise<unknown> {
  const model = process.env.MISTRAL_MODEL || 'mistral-5-nano'
  // Newer models refuse a temperature, and set it from how much they reason.
  const takesTemperature = /^(mistral-small|ministral)/.test(model)
  // Copying a recipe out doesn't need any reasoning, but only some models can
  // turn it off. The rest use their own default.
  const reasoningEffort = process.env.MISTRAL_REASONING_EFFORT || (model.startsWith('mistral-small') ? 'none' : undefined)
  const response = await fetch(new URL('/v1/chat/completions', process.env.MISTRAL_URL || 'https://api.mistral.ai'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.MISTRAL_API_KEY}` },
    signal: AbortSignal.timeout(MISTRAL_TIMEOUT_MS),
    body: JSON.stringify({
      model,
      ...(takesTemperature && { temperature: 0 }),
      ...(reasoningEffort && { reasoning_effort: reasoningEffort }),
      // Leaves room for reasoning, which may count towards it.
      max_tokens: 16_000,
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

/**
 * Tries each provider until one gives a reply that `read` accepts. Every
 * attempt is added to `calls` as well as printed.
 */
export async function askAi<T>(request: AiRequest, read: (reply: unknown) => T, log: AiLog, calls: AiCall[] = []): Promise<T> {
  const prompt = `${request.instructions}\n\n${request.text}`
  let rejected: ImportError | null = null
  for (const name of enabledProviders()) {
    const started = Date.now()
    const record = (result: Pick<AiCall, 'reply' | 'error'>) => {
      const call = { provider: name, name: request.name, prompt, seconds: Math.round((Date.now() - started) / 100) / 10, ...result }
      calls.push(call)
      return call
    }
    try {
      // Plain text rather than the JSON logger, so prompts are readable.
      console.log(`\n--- Sent to ${name}: ${request.name} ---\n${prompt}\n`)
      const reply = await PROVIDERS[name]!.ask(request).catch((err: unknown) => {
        record({ error: err instanceof Error ? err.message : String(err) })
        throw err
      })
      const { seconds } = record({ reply })
      console.log(`--- Reply from ${name}: ${request.name} (${seconds}s) ---\n${JSON.stringify(reply, null, 2)}\n`)
      return read(reply)
    } catch (err) {
      // A second opinion is worth having here too: a small model can miss a recipe.
      if (err instanceof ImportError) rejected = err
      log(err, `Asking ${name} for the ${request.name} failed`)
    }
  }
  throw rejected ?? new ImportError("The recipe reader isn't available right now. Try again later, or fill in the form by hand.")
}
