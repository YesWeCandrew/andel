import type { AiCall } from '../../../shared/recipe'

/** Prints an import's exchanges with the AI to the browser's console. */
export function logAiCalls(calls: AiCall[]) {
  calls.forEach(({ provider, name, prompt, seconds, reply, error }) => {
    console.groupCollapsed(`AI: ${name} (${provider}, ${seconds}s)${error ? ' - failed' : ''}`)
    console.log(`Sent:\n${prompt}`)
    console.log(error ? `Failed: ${error}` : `Reply:\n${JSON.stringify(reply, null, 2)}`)
    console.groupEnd()
  })
}
