// src/routes/recipe_import.ts
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { ImportError, importRecipe, safeFetch } from '../lib/recipeImport/index.ts'
import { getKnownProducts } from '../lib/knownProducts.ts'
import { MAX_PHOTO_BYTES } from '../lib/uploads.ts'
import type { AiCall, ImportRecipeInput, RecipeImportStatus } from '../../../shared/recipe.ts'

// Jobs live in memory: there's a single server process, and an import lost to
// a restart only needs pasting again.
const jobs = new Map<string, RecipeImportStatus>()
const JOB_LIFETIME_MS = 15 * 60 * 1000
const MAX_RUNNING_JOBS = 5

export async function recipeImportRoutes(app: FastifyInstance) {

  // POST /recipe_import — start reading a recipe from a link or pasted text.
  // Replies straight away with an id to poll; nothing is saved to the database.
  app.post('/recipe_import', async (request, reply) => {
    const { input } = (request.body ?? {}) as Partial<ImportRecipeInput>
    if (typeof input !== 'string' || !input.trim()) {
      reply.code(400)
      return { error: 'Paste a link or some recipe text first.' }
    }
    if ([...jobs.values()].filter((job) => job.status === 'pending').length >= MAX_RUNNING_JOBS) {
      reply.code(429)
      return { error: 'Other recipes are still being read. Try again in a minute.' }
    }

    const id = randomUUID()
    // Filled in as the import goes, so the browser sees each call as it finishes.
    const ai_calls: AiCall[] = []
    jobs.set(id, { status: 'pending', ai_calls })
    getKnownProducts()
      .then((known) => importRecipe(input, known, (err, message) => request.log.warn({ err }, message), ai_calls))
      .then((draft) => jobs.set(id, { status: 'done', draft, ai_calls }))
      .catch((err) => {
        request.log.warn({ err }, 'Recipe import failed')
        const error = err instanceof ImportError ? err.message : 'Something went wrong reading that recipe.'
        jobs.set(id, { status: 'failed', error, ai_calls })
      })
      .finally(() => setTimeout(() => jobs.delete(id), JOB_LIFETIME_MS).unref())

    reply.code(202)
    return { id }
  })

  // GET /recipe_import/:id — where an import has got to. Polled, so requests
  // aren't logged: they'd bury what ai.ts prints.
  app.get('/recipe_import/:id', { logLevel: 'warn' }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const job = jobs.get(id)
    if (!job) {
      reply.code(404)
      return { error: 'That import has expired. Please try again.' }
    }
    return job
  })

  // GET /recipe_import/:id/photo — the photo found on an imported page, passed
  // through so the form can preview it and upload it like any other photo.
  app.get('/recipe_import/:id/photo', async (request, reply) => {
    const { id } = request.params as { id: string }
    const job = jobs.get(id)
    if (job?.status !== 'done' || !job.draft.photo_url) {
      reply.code(404)
      return { error: 'No photo to import' }
    }
    try {
      const photo = await safeFetch(job.draft.photo_url, { accept: 'image/jpeg,image/png,image/webp', maxBytes: MAX_PHOTO_BYTES })
      const type = photo.contentType.split(';')[0]!.trim().toLowerCase()
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) throw new ImportError('Unsupported photo type')
      return reply.type(type).header('X-Content-Type-Options', 'nosniff').send(photo.body)
    } catch (err) {
      request.log.warn({ err }, 'Recipe photo import failed')
      reply.code(502)
      return { error: "Couldn't import the photo" }
    }
  })
}
