import type { AiCall } from '../../../shared/recipe'

/** Prints an import's exchanges with the AI to the browser's console. */
export function logAiCalls(calls: AiCall[]) {
  calls.forEach(({ provider, name, prompt, seconds, reply, error }) => {
    console.log(`AI: sent to ${provider} (${name})\n\n${prompt}`)
    console.log(
      error
        ? `AI: ${provider} failed after ${seconds}s (${name})\n\n${error}`
        : `AI: reply from ${provider} in ${seconds}s (${name})\n\n${JSON.stringify(reply, null, 2)}`,
    )
  })
}
