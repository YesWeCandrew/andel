// src/lib/recipeImport/page.ts
//
// Pulls a recipe out of a web page: schema.org structured data where the page
// has it, otherwise the page's readable text for the AI step to work from.
import { Parser } from 'htmlparser2'
import type { CreateRecipeInput } from '../../../../shared/recipe.ts'
import { parseIngredient } from '../../../../shared/ingredientParser.ts'

const SKIPPED_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg', 'nav', 'footer', 'iframe', 'select', 'button'])
const INLINE_TAGS = new Set(['a', 'abbr', 'b', 'bdi', 'cite', 'code', 'em', 'i', 'label', 'mark', 'q', 's', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'wbr'])

export interface PageContent {
  /** Recipe from the page's structured data, if it has a usable one. */
  recipe: CreateRecipeInput | null
  photoUrl: string | null
  text: string
}

/** Drops tags and decodes entities, keeping block elements on separate lines. */
function readHtml(html: string) {
  const jsonLd: string[] = []
  let text = ''
  let socialImage: string | null = null
  let inJsonLd = false
  const skipping: string[] = []

  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === 'script' && /^application\/ld\+json/i.test(attributes.type ?? '')) {
        inJsonLd = true
        jsonLd.push('')
      } else if (name === 'meta' && (attributes.property ?? attributes.name) === 'og:image') {
        socialImage ??= attributes.content || null
      }
      if (SKIPPED_TAGS.has(name)) skipping.push(name)
      if (!INLINE_TAGS.has(name)) text += '\n'
    },
    ontext(data) {
      if (inJsonLd) jsonLd[jsonLd.length - 1] += data
      else if (skipping.length === 0) text += data.replace(/\s+/g, ' ')
    },
    onclosetag(name) {
      if (name === 'script') inJsonLd = false
      if (skipping[skipping.length - 1] === name) skipping.pop()
      if (!INLINE_TAGS.has(name)) text += '\n'
    },
  }, { decodeEntities: true })
  parser.end(html)

  const lines = text.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean)
  return { jsonLd, socialImage, text: lines.join('\n') }
}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value])

/** Recipes can be top level, in a list, or nested under @graph / mainEntity. */
function findRecipe(node: unknown, depth = 0): Json | null {
  if (depth > 6) return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findRecipe(child, depth + 1)
      if (found) return found
    }
    return null
  }
  if (!isObject(node)) return null
  if (asArray(node['@type']).some((type) => typeof type === 'string' && /(^|\/)Recipe$/.test(type))) return node
  return findRecipe(node['@graph'], depth + 1) ?? findRecipe(node.mainEntity, depth + 1)
}

/** Structured data often carries HTML tags and entities inside its strings. */
function cleanText(value: unknown): string {
  return typeof value === 'string' ? readHtml(value).text : ''
}

/** Steps come as one string, a list of strings, HowToSteps, or HowToSections of steps. */
function readSteps(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(readSteps)
  if (typeof node === 'string') return cleanText(node).split('\n').filter(Boolean)
  if (!isObject(node)) return []
  if (node.itemListElement) return [cleanText(node.name), ...readSteps(node.itemListElement)].filter(Boolean)
  return [cleanText(node.text) || cleanText(node.name)].filter(Boolean)
}

function readServings(value: unknown): number | undefined {
  for (const item of asArray(value)) {
    const match = /\d+/.exec(String(item))
    if (match && Number(match[0]) > 0) return Number(match[0])
  }
  return undefined
}

function readImage(value: unknown): string | null {
  for (const item of asArray(value)) {
    const url = isObject(item) ? item.url ?? item.contentUrl : item
    if (typeof url === 'string' && url) return url
  }
  return null
}

function toRecipe(node: Json): CreateRecipeInput | null {
  const name = cleanText(node.name).replace(/\n/g, ' ')
  const ingredients = asArray(node.recipeIngredient ?? node.ingredients)
    .map((line) => cleanText(line).replace(/\n/g, ' '))
    .filter(Boolean)
    .map(parseIngredient)
  if (!name || ingredients.length === 0) return null

  return {
    name,
    description: cleanText(node.description),
    steps: readSteps(node.recipeInstructions).join('\n\n'),
    servings: readServings(node.recipeYield ?? node.yield) ?? 1,
    ingredients,
  }
}

function resolveUrl(url: string | null, base: URL): string | null {
  try {
    return url ? new URL(url, base).href : null
  } catch {
    return null
  }
}

export function readRecipePage(html: string, pageUrl: URL): PageContent {
  const { jsonLd, socialImage, text } = readHtml(html)

  for (const block of jsonLd) {
    let data: unknown
    try {
      // Raw line breaks inside strings are invalid JSON but common in the wild.
      data = JSON.parse(block.replace(/[\u0000-\u001f]+/g, ' '))
    } catch {
      continue
    }
    const node = findRecipe(data)
    if (!node) continue
    const recipe = toRecipe(node)
    const photoUrl = resolveUrl(readImage(node.image) ?? socialImage, pageUrl)
    if (recipe) return { recipe, photoUrl, text }
  }

  return { recipe: null, photoUrl: resolveUrl(socialImage, pageUrl), text }
}
