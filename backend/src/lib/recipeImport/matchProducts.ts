// src/lib/recipeImport/matchProducts.ts
//
// Lines an imported recipe up with the products already in use, so "eggplant"
// becomes the household's "Aubergine" and "1 tsp salt" its usual "5 ml". The
// shopping list only adds up amounts with the same product and unit.
//
// The model only says which product is which; amounts are worked out here, as
// small models get the sums wrong.
import type { AiCall, CreateRecipeInput, RecipeIngredientInput } from '../../../../shared/recipe.ts'
import { askAi, isAiEnabled } from './ai.ts'
import type { AiLog } from './ai.ts'

/** A product used in several recipes, and how it's usually measured. */
export interface KnownProduct {
  product: string
  /** How many recipes use it. */
  uses: number
  unit: string
  /** A typical amount, in `unit`. */
  quantity: number
}

// Used this often, a product is clearly the household's own name for the thing.
// Below it, an exact match may itself be a stray synonym ("Eggplant" when
// "Aubergine" is the usual one), so it's worth asking about.
const WELL_USED = 3

const PIECE = 'piece'
// Each unit's size in the first one listed.
const CONVERTIBLE_UNITS: Record<string, number>[] = [
  { ml: 1, tsp: 5, tbsp: 15, cup: 240, pint: 568 },
  { gram: 1, oz: 28.35, lb: 453.6 },
]
const VAGUE_UNITS = ['pinch', 'handful']

/** The same for "Tomatoes" and "tomato". Only for comparing, never for showing. */
function toKey(name: string): string {
  return name.trim().toLowerCase().split(/[\s-]+/)
    .map((word) => word.replace(/leaves$/, 'leaf').replace(/ies$/, 'y').replace(/oes$/, 'o').replace(/([^sui])s$/, '$1'))
    .join(' ')
    // The parser's name for "2 cloves garlic".
    .replace(/^garlic clove$/, 'garlic')
}

const INSTRUCTIONS = `You match a recipe's ingredients to a household's own product list. Reply with JSON only.

The reply has one entry per ingredient: the ingredient's name, then the product on the list that is the same thing, copied exactly, or "" if there isn't one.

A match is the same food under another name, such as a British and an American word for it, a plural, or a plain version of a basic seasoning ("sea salt" is salt, "black pepper" is pepper).
The list has the most used products first. If more than one is the same thing, choose the one nearest the top, even when a later one is spelled exactly like the ingredient.
A related or similar food is not a match: a different variety, colour, cut or form (fresh, dried, ground, tinned, paste, juice, powder) is a different product. Lemon juice is not lemon. If in doubt, answer "".`

const FORMS = ['juice', 'paste', 'powder', 'flake', 'seed']
const COLOURS = ['red', 'green', 'yellow', 'orange', 'white', 'brown', 'black', 'purple']

/**
 * Models happily call a red chilli a green one, or brown rice basmati. A coloured
 * ingredient can only be a product of that colour, a plain one ("black pepper"
 * is pepper) or one with another name altogether.
 */
function isOtherColour(ingredient: string, product: string): boolean {
  const [from, to] = [toKey(ingredient).split(' '), toKey(product).split(' ')]
  const colour = COLOURS.find((name) => from.includes(name))
  if (!colour || to.includes(colour)) return false
  const noun = to[to.length - 1]!
  // Red pepper flakes and chilli flakes share a form, not a food.
  const sameNoun = noun === from[from.length - 1] && !FORMS.includes(noun)
  return COLOURS.some((name) => to.includes(name)) || (sameNoun && to.length > 1)
}

/** Lime juice isn't a lime, or lemon juice, and coriander powder isn't the herb. */
function isOtherForm(ingredient: string, product: string): boolean {
  const [from, to] = [ingredient, product].map((name) => toKey(name).replace(/\bpur[ée]e\b/, 'paste').split(' ')) as [string[], string[]]
  if (FORMS.some((form) => from.includes(form) !== to.includes(form))) return true
  return to.includes('juice') && !to.every((word) => from.includes(word))
}

async function askForMatches(names: string[], known: KnownProduct[], log: AiLog, calls?: AiCall[]): Promise<Map<string, KnownProduct>> {
  const byName = new Map(known.map((entry) => [entry.product.toLowerCase(), entry]))
  const text = `Products:\n${known.map(({ product }) => product).join('\n')}\n\nIngredients:\n${names.join('\n')}`
  // Naming every ingredient in the schema means none can be skipped or renamed,
  // and keeps the reply short, which is what takes a local model the time.
  const schema = {
    type: 'object',
    properties: Object.fromEntries(names.map((name) => [name, { type: 'string' }])),
    required: names,
    additionalProperties: false,
  }
  return askAi({ name: 'product_matches', instructions: INSTRUCTIONS, text, schema }, (reply) => {
    if (typeof reply !== 'object' || reply === null) throw new Error('Reply was not an object')
    const found = new Map<string, KnownProduct>()
    for (const [name, product] of Object.entries(reply)) {
      // Anything not on the list was made up.
      const entry = typeof product === 'string' ? byName.get(product.trim().toLowerCase()) : undefined
      if (entry && !isOtherColour(name, entry.product) && !isOtherForm(name, entry.product)) found.set(name, entry)
    }
    return found
  }, log, calls)
}

const joinNotes = (...notes: (string | undefined)[]) => notes.filter(Boolean).join(', ')

/** Puts an amount in the product's usual unit, where that can be done exactly. */
export function toUsualAmount(ingredient: RecipeIngredientInput, known: KnownProduct): RecipeIngredientInput {
  const unit = ingredient.unit || PIECE
  if (unit === known.unit) return { ...ingredient, unit }

  const scale = CONVERTIBLE_UNITS.find((units) => known.unit in units)
  if (!scale) return ingredient
  if (unit in scale) {
    const quantity = ingredient.quantity * scale[unit]! / scale[known.unit]!
    return { ...ingredient, unit: known.unit, quantity: Math.round(quantity * 100) / 100 }
  }

  // "Pinch of salt", or just "salt", which would otherwise be one piece of it.
  // A digit in the note means there was an amount, such as "400g each".
  const isPinch = VAGUE_UNITS.includes(unit)
  const hasNoAmount = unit === PIECE && ingredient.quantity === 1 && !/\d/.test(ingredient.note ?? '')
  if (!isPinch && !hasNoAmount) return ingredient
  return {
    ...ingredient,
    unit: known.unit,
    quantity: known.quantity,
    note: joinNotes(isPinch ? unit : '', ingredient.note),
  }
}

/** Never fails: without an AI, only products with the same name are matched. */
export async function matchProducts(recipe: CreateRecipeInput, known: KnownProduct[], log: AiLog, calls?: AiCall[]): Promise<CreateRecipeInput> {
  const ingredients = recipe.ingredients ?? []
  const sorted = [...known].sort((a, b) => b.uses - a.uses)
  const byKey = new Map([...sorted].reverse().map((entry) => [toKey(entry.product), entry]))
  const sameName = (name: string) => byKey.get(toKey(name))

  const unsure = [...new Set(ingredients.map(({ product }) => product))]
    .filter((name) => (sameName(name)?.uses ?? 0) < WELL_USED)
  let matches = new Map<string, KnownProduct>()
  if (unsure.length > 0 && sorted.length > 0 && isAiEnabled()) {
    try {
      matches = await askForMatches(unsure, sorted, log, calls)
    } catch (err) {
      log(err, 'Matching ingredients to known products failed')
    }
  }

  return {
    ...recipe,
    ingredients: ingredients.map((ingredient) => {
      const same = sameName(ingredient.product)
      const match = matches.get(ingredient.product) ?? same
      if (!match) return ingredient
      // The steps still use the recipe's own word, so keep it in sight.
      const renamed = toKey(match.product) !== toKey(ingredient.product)
      const usual = toUsualAmount(ingredient, match)
      return { ...usual, product: match.product, note: joinNotes(usual.note, renamed ? ingredient.product : '') }
    }),
  }
}
