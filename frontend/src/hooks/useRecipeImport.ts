import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '../api/client'
import { recipeApi } from '../api/recipe'
import type { CreateRecipeInput } from '../api/recipe'
import { logAiCalls } from '../lib/aiLog'
import { getErrorMessage } from '../lib/errors'

const POLL_MS = 1500
// Phones drop connections when they sleep, so a few failed polls aren't fatal.
const MAX_FAILED_POLLS = 5

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Reads a recipe from a link or pasted text on the server, and resolves with
 * a draft (and photo, if the page had one) to pre-fill the form with.
 */
export function useRecipeImport(onImported: (recipe: CreateRecipeInput, photo: File | null) => void) {
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const start = useCallback(
    async (input: string) => {
      setImporting(true)
      setError(null)
      try {
        const { id } = await recipeApi.startImport(input)

        let failedPolls = 0
        let loggedCalls = 0
        while (mounted.current) {
          await wait(POLL_MS)
          let job
          try {
            job = await recipeApi.getImport(id)
            failedPolls = 0
          } catch (err) {
            if (err instanceof ApiError || ++failedPolls >= MAX_FAILED_POLLS) throw err
            continue
          }

          logAiCalls(job.ai_calls.slice(loggedCalls))
          loggedCalls = job.ai_calls.length
          if (job.status !== 'pending' && loggedCalls === 0) console.log('AI: not needed for this import')

          if (job.status === 'failed') throw new Error(job.error)
          if (job.status === 'done') {
            // The recipe is still worth having if its photo can't be fetched.
            const photo = job.draft.photo_url ? await recipeApi.getImportPhoto(id).catch(() => null) : null
            if (mounted.current) onImported(job.draft.recipe, photo)
            return
          }
        }
      } catch (err) {
        if (mounted.current) setError(getErrorMessage(err, 'Something went wrong, please try again'))
      } finally {
        if (mounted.current) setImporting(false)
      }
    },
    [onImported],
  )

  return { importing, error, start }
}
