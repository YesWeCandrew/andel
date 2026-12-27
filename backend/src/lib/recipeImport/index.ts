// src/lib/recipeImport/index.ts
import type { AiCall, RecipeDraft, RecipeText } from '../../../../shared/recipe.ts'
import type { AiLog } from './ai.ts'
import { ImportError } from './errors.ts'
import { matchProducts } from './matchProducts.ts'
import type { Household } from './matchProducts.ts'
import { readRecipePage } from './page.ts'
import { parseRecipeText } from './parseText.ts'
import { safeFetch } from './safeFetch.ts'

export { ImportError } from './errors.ts'
export { safeFetch } from './safeFetch.ts'

const MAX_PAGE_BYTES = 5 * 1024 * 1024
// Sized to fit the context window parseText.ts asks Ollama for, with room to reply.
export const MAX_TEXT_LENGTH = 20_000

/**
 * The link in the input, if a link is what was pasted: on its own, or with
 * the short message that "Share" buttons put around it.
 */
export function findLink(input: string): string | null {
  const trimmed = input.trim()
  const link = /https?:\/\/[^\s<>"]+/i.exec(trimmed)
  if (link) {
    const surrounding = trimmed.length - link[0].length
    return surrounding <= 200 && trimmed.split('\n').length <= 4 ? link[0].replace(/[.,!)\]]+$/, '') : null
  }
  return /^(?:[a-z0-9-]+\.)+[a-z]{2,}\/\S*$/i.test(trimmed) ? `https://${trimmed}` : null
}

/** Long pages are cut down to the part around the ingredients. */
export function trimPageText(text: string): string {
  if (text.length <= MAX_TEXT_LENGTH) return text
  // The last heading-like mention: earlier ones tend to be "jump to" links.
  const headings = [...text.matchAll(/^ingredients\b.{0,20}$/gim)]
  const anchor = headings[headings.length - 1]?.index ?? 0
  const start = Math.max(0, Math.min(anchor - 3000, text.length - MAX_TEXT_LENGTH))
  return text.slice(start, start + MAX_TEXT_LENGTH)
}

export async function importRecipe(input: string, household: Household, log: AiLog, calls: AiCall[] = []): Promise<RecipeDraft> {
  const { recipe, photo_url } = await readRecipe(input, log, calls)
  return { recipe: { ...recipe, ingredients: await matchProducts(recipe.ingredients, household, log, calls) }, photo_url }
}

async function readRecipe(input: string, log: AiLog, calls: AiCall[]): Promise<{ recipe: RecipeText; photo_url: string | null }> {
  const link = findLink(input)
  if (!link) {
    if (input.length > MAX_TEXT_LENGTH) throw new ImportError('That text is too long. Paste just the recipe itself.')
    return { recipe: await parseRecipeText(input, log, calls), photo_url: null }
  }

  const file = await safeFetch(link, { accept: 'text/html,application/xhtml+xml', maxBytes: MAX_PAGE_BYTES })
  if (!/html/i.test(file.contentType)) throw new ImportError("That link isn't a web page. Try pasting the recipe text instead.")
  const charset = /charset=["']?([\w-]+)/i.exec(file.contentType)?.[1] ?? 'utf-8'
  let html: string
  try {
    html = new TextDecoder(charset).decode(file.body)
  } catch {
    html = file.body.toString('utf8')
  }

  const page = readRecipePage(html, file.url)
  const recipe = page.recipe ?? await parseRecipeText(trimPageText(page.text), log, calls)
  return { recipe, photo_url: page.photoUrl }
}
