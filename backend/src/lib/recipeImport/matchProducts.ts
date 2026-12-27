// src/lib/recipeImport/matchProducts.ts
//
// Turns an imported recipe's ingredient lines into the products and units
// already in use, so "2 eggplants" becomes 2 of the household's "Aubergine" and
// "1 stock cube in 500ml water" 500 ml of "Vegetable Stock". The shopping list
// only adds up amounts with the same product and unit.
//
// The model reads each whole line and answers with a product and an amount. It
// also quotes the words it took the amount from, which keeps it to what the
// line says and lets the answer be checked: small models slip up on sums.
import { parseIngredient } from '../../../../shared/ingredientParser.ts'
import type { ParsedIngredient } from '../../../../shared/ingredientParser.ts'
import type { AiCall, RecipeIngredientInput } from '../../../../shared/recipe.ts'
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

const INSTRUCTIONS = `You read a recipe's ingredient lines for a household, using its own product names and units. Reply with JSON only.

You get the household's products, most used first, each with the unit it's measured in. For each numbered line reply with "product | measure | amount":
- product: the product on the list that is the same thing, copied exactly, or "none".
- measure: the words in the line that say how much of that product there is, copied exactly, such as "2 tbsp" or "400ml". "none" if there's no real amount, as in "a pinch", "a handful" or "to taste".
- amount: that measure as a number and the product's unit, such as "30 ml". If product is "none", use gram, ml or piece. "none" if measure is "none".

Choosing the product:
- A match is the same food under another name, such as a British and an American word for it, a plural, or a plain version of a basic seasoning ("sea salt" is salt, "black pepper" is pepper).
- If more than one is the same thing, choose the one nearest the top of the list, even when a later one is spelled exactly like the ingredient.
- A similar food is not a match: a different variety, colour or form (juice, paste, powder, seeds) is a different product. If in doubt, answer "none".

Choosing the measure:
- Read the whole line, as the amount that matters may not come first. Think about what ends up in the dish: "1 stock cube dissolved in 300ml water" is 300ml of stock, not 1.
- For tins and packs measured in gram or ml, use their total size: "2 x 400g tins" is 800. A tin with no size is 400.
- For a range, use the larger amount.
- 1 tsp is 5 ml, 1 tbsp is 15 ml, 1 cup is 240 ml, 1 oz is 28 gram, 1 lb is 454 gram.`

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

interface Answer {
  product: string
  measure: string
  quantity: number
  unit: string
}

/** Reads "Olive oil | 2 tbsp | 30 ml". */
function readAnswer(value: unknown): Answer | null {
  if (typeof value !== 'string') return null
  const [product = '', measure = '', amount = ''] = value.split('|')
    .map((part) => part.trim().replace(/^none$/i, ''))
  const [, quantity, unit = ''] = /^(\d+(?:\.\d+)?)\s*(.*)$/.exec(amount) ?? []
  return { product, measure, quantity: Number(quantity ?? 0), unit: unit.toLowerCase() }
}

async function askAboutLines(lines: string[], known: KnownProduct[], log: AiLog, calls?: AiCall[]): Promise<Map<string, Answer>> {
  // Naming every line in the schema means none can be skipped. One string for
  // each keeps the reply short, which is what takes a local model the time.
  const numbers = lines.map((_, index) => String(index + 1))
  const schema = {
    type: 'object',
    properties: Object.fromEntries(numbers.map((number) => [number, { type: 'string' }])),
    required: numbers,
    additionalProperties: false,
  }
  const text = `Products:\n${known.map(({ product, unit }) => `${product} (${unit})`).join('\n')}\n\nLines:\n${lines.map((line, index) => `${index + 1}. ${line}`).join('\n')}`
  return askAi({ name: 'ingredients', instructions: INSTRUCTIONS, text, schema }, (reply) => {
    if (typeof reply !== 'object' || reply === null) throw new Error('Reply was not an object')
    const answers = new Map<string, Answer>()
    lines.forEach((line, index) => {
      const answer = readAnswer((reply as Record<string, unknown>)[index + 1])
      if (answer) answers.set(line, answer)
    })
    return answers
  }, log, calls)
}

const joinNotes = (...notes: (string | undefined)[]) => [...new Set(notes.filter(Boolean))].join(', ')

const scaleOf = (unit: string) => CONVERTIBLE_UNITS.find((units) => unit in units)

/** The same amount in another unit, or null if that can't be done exactly. */
function convert(quantity: number, from: string, to: string): number | null {
  if (from === to) return quantity
  const scale = scaleOf(from)
  if (!scale || !(to in scale)) return null
  return Math.round(quantity * scale[from]! / scale[to]! * 100) / 100
}

/** Puts an amount in the product's usual unit, going only by the parsed line. */
export function toUsualAmount(ingredient: RecipeIngredientInput, known: KnownProduct): RecipeIngredientInput {
  const unit = ingredient.unit || PIECE
  const converted = convert(ingredient.quantity, unit, known.unit)
  if (converted !== null) return { ...ingredient, unit: known.unit, quantity: converted }

  // "Pinch of salt", or just "salt", which would otherwise be one piece of it.
  // A digit in the note means there was an amount, such as "400g each".
  const isPinch = VAGUE_UNITS.includes(unit)
  const hasNoAmount = unit === PIECE && ingredient.quantity === 1 && !/\d/.test(ingredient.note ?? '')
  if (!scaleOf(known.unit) || (!isPinch && !hasNoAmount)) return ingredient
  return {
    ...ingredient,
    unit: known.unit,
    quantity: known.quantity,
    note: joinNotes(isPinch ? unit : '', ingredient.note),
  }
}

// "400ml", "1.5 kg" or the whole of "2 x 400g".
const MEASURE = /(?:(\d+)\s*x\s*)?(\d+(?:\.\d+)?\s*[a-z]+)\b/gi

/**
 * The amount given elsewhere in the line in the product's usual kind of unit.
 * Stock is measured in ml, so "1 stock pot, mixed with 400ml water" is 400 ml.
 * Null if there isn't one, or there are several to choose from.
 */
function findUsualMeasure(line: string, usualUnit: string): number | null {
  if (!scaleOf(usualUnit)) return null
  const found = new Set<number>()
  for (const [, times, measure] of line.replace(/×/g, 'x').matchAll(MEASURE)) {
    const { quantity, unit } = parseIngredient(`${measure} thing`)
    const converted = unit ? convert(quantity * Number(times ?? 1), unit, usualUnit) : null
    if (converted !== null) found.add(converted)
  }
  return found.size === 1 ? [...found][0]! : null
}

const squash = (text: string) => text.toLowerCase().replace(/\s+/g, '')

/**
 * The model's amount, corrected or refused by what the words it quoted say.
 * Null means the parsed line is a better bet.
 */
function checkAmount(line: string, answer: Answer, usualUnit: string | undefined): { quantity: number; unit: string; note: string } | null {
  const { measure, quantity } = answer
  if (!/\d|[½⅓⅔¼¾⅛]/.test(measure) || !squash(line).includes(squash(measure))) return null
  const unit = usualUnit ?? (['gram', 'ml', PIECE].includes(answer.unit) ? answer.unit : undefined)
  if (!unit) return null

  // "2 tbsp" to ml is only a sum, so do it here.
  const quoted = parseIngredient(`${measure} thing`)
  const quotedUnit = quoted.unit || PIECE
  const exact = convert(quoted.quantity, quotedUnit, unit)
  if (exact !== null && !(quotedUnit === PIECE && quoted.note)) return { quantity: exact, unit, note: '' }
  // Between weight and volume it depends on the food, and models just copy the number.
  if (scaleOf(quotedUnit)) return { quantity: quoted.quantity, unit: quotedUnit, note: '' }
  // A tin, a pack or a "400g block" takes the model's word for it.
  return quantity > 0 && answer.unit === unit ? { quantity, unit, note: measure } : null
}

/** Never fails: without an AI, lines are read by rules, and only matched to products of the same name. */
export async function matchProducts(lines: string[], known: KnownProduct[], log: AiLog, calls?: AiCall[]): Promise<RecipeIngredientInput[]> {
  const sorted = [...known].sort((a, b) => b.uses - a.uses)
  const byKey = new Map([...sorted].reverse().map((entry) => [toKey(entry.product), entry]))
  const byName = new Map(sorted.map((entry) => [entry.product.toLowerCase(), entry]))

  // "2 tsp paprika" needs no thought if that's the usual name and unit is a sum away.
  const isClear = ({ product, quantity, unit, note }: ParsedIngredient) => {
    const same = byKey.get(toKey(product))
    return same !== undefined && same.uses >= WELL_USED && !/\d/.test(note) && convert(quantity, unit || PIECE, same.unit) !== null
  }
  const unclear = [...new Set(lines)].filter((line) => !isClear(parseIngredient(line)))
  let answers = new Map<string, Answer>()
  if (unclear.length > 0 && sorted.length > 0 && isAiEnabled()) {
    try {
      answers = await askAboutLines(unclear, sorted, log, calls)
    } catch (err) {
      log(err, 'Matching ingredients to known products failed')
    }
  }

  return lines.map((line) => {
    const parsed = parseIngredient(line)
    const answer = answers.get(line)
    // Anything not on the list was made up.
    const suggested = byName.get(answer?.product.toLowerCase() ?? '')
    const refused = suggested && (isOtherColour(parsed.product, suggested.product) || isOtherForm(parsed.product, suggested.product))
    const match = (refused ? undefined : suggested) ?? byKey.get(toKey(parsed.product))

    const isExact = match && convert(parsed.quantity, parsed.unit || PIECE, match.unit) !== null
    const measured = match && !isExact ? findUsualMeasure(line, match.unit) : null
    const amount = match && measured !== null ? { quantity: measured, unit: match.unit, note: '' }
      : answer && !refused ? checkAmount(line, answer, match?.unit) : null
    const usual = amount
      ? { ...parsed, ...amount, note: joinNotes(amount.note, parsed.note) }
      : match ? toUsualAmount(parsed, match) : parsed
    if (!match) return usual
    // The steps still use the recipe's own word, so keep it in sight.
    const renamed = toKey(match.product) !== toKey(parsed.product)
    return { ...usual, product: match.product, note: joinNotes(usual.note, renamed ? parsed.product : '') }
  })
}
