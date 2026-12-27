// src/lib/recipeImport/matchProducts.ts
//
// Turns an imported recipe's ingredient lines into the products and units
// already in use, so "2 eggplants" becomes 2 of the household's "Aubergine" and
// "1 stock cube in 500ml water" 500 ml of "Vegetable Stock". The shopping list
// only adds up amounts with the same product and unit.
//
// The model reads each whole line and answers with a product, unit and quantity.
// Quantities are checked against the line, as small models slip up on sums.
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

/** What the household already uses, for imports to fit in with. */
export interface Household {
  products: KnownProduct[]
  /** Every unit there is to pick from. */
  units: string[]
}

/** The same for "Tomatoes" and "tomato". Only for comparing, never for showing. */
function toKey(name: string): string {
  return name.trim().toLowerCase().split(/[\s-]+/)
    .map((word) => word.replace(/leaves$/, 'leaf').replace(/ies$/, 'y').replace(/oes$/, 'o').replace(/([^sui])s$/, '$1'))
    .join(' ')
    // The parser's name for "2 cloves garlic".
    .replace(/^garlic clove$/, 'garlic')
}

const INSTRUCTIONS = `Match a recipe's ingredient lines to known products, units and quantities. When there's no match we know we need to create a new product. Reply with JSON only.

You get the household's products, most used first, each with the unit it is typically measured in. After that are all of the units that are available. You can use these if you can't convert to the typical unit for that product easily.

For each numbered ingredient line reply with "product | unit | quantity":
- product: the product on the list that is the SAME thing, copied exactly, or if there's no match the word for the product.
- unit: the way that we are measuring the product, for example, ml, gram, piece or tablespoon. Use the most used one for the product if you can. If the provided measure can't be matched to the most common one for that item, pick the best fitting option.
- quantity: that quantity of that unit of product required.

For example: if you were told a product was "Vegetable stock (ml)" and you got given the ingredient: "1. Hot vegetable stock cubes, combined with boiling water to make 400ml of stock." You should respond {"1": "Vegetable stock | ml | 400"}

Choosing the product:
- A product doesn't need to match to something in the list. Only choose a match if it is literally the same, or is the same food under another name, such as a British and an American word for it, a plural, or a plain version of a basic seasoning ("sea salt" is salt, "black pepper" is pepper).
- If more than one is the same thing, choose the most similar to the one in the ingredient, or if they are synonyms (like aubergine and eggplant) choose the one nearest the top of the list, even when a later one is spelled exactly like the ingredient.
- A similar food is not a match: a different variety, colour or form (juice, paste, powder, seeds) is a different product. If in doubt, treat it as no match and give your best summary.
- Before matching, ask: could I swap one for the other without the recipe changing? A new product is better than a wrong match.

Choosing the measure:
- Read the whole line. Stock made from a cube, pot or powder is measured by its water: in "1 stock cube dissolved in 300ml water" the measure is "300ml", not "1", because it makes 300 ml of stock.
- For tins and packs measured in gram or ml, use their total size: "2 x 400g tins" is 800. A tin with no size is 400.
- For a range, use the larger amount.
- 1 tsp is 5 ml, 1 tbsp is 15 ml, 1 cup is 240 ml, 1 oz is 28 gram, 1 lb is 454 gram.
- Reasonable assumptions about quantities are encouraged, but only match a product if it's the same food.`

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
  /** Blank if it gave none. */
  product: string
  unit: string
  quantity: number
}

/** Reads "Olive oil | ml | 30". */
function readAnswer(value: unknown, units: string[]): Answer | null {
  if (typeof value !== 'string') return null
  const [product, unit, quantity] = value.split('|').map((part) => part.trim())
  if (product === undefined || !unit || quantity === undefined) return null
  return {
    // Products are listed as "Olive oil (ml)", which can get copied whole.
    product: product.replace(/\s*\([^)]*\)$/, '').replace(/^none$/i, ''),
    // "tablespoons" is tbsp, and so on.
    unit: units.find((name) => name.toLowerCase() === unit.toLowerCase()) ?? (parseIngredient(`1 ${unit} thing`).unit || PIECE),
    quantity: Number(/^\d+(?:\.\d+)?/.exec(quantity)?.[0] ?? 0),
  }
}

async function askAboutLines(lines: string[], { products, units }: Household, log: AiLog, calls?: AiCall[]): Promise<Map<string, Answer>> {
  // Naming every line in the schema means none can be skipped. One string for
  // each keeps the reply short, which is what takes a local model the time.
  const numbers = lines.map((_, index) => String(index + 1))
  const schema = {
    type: 'object',
    properties: Object.fromEntries(numbers.map((number) => [number, { type: 'string' }])),
    required: numbers,
    additionalProperties: false,
  }
  const text = [
    `Products:\n${products.map(({ product, unit }) => `${product} (${unit})`).join('\n')}`,
    `Units:\n${units.join('\n')}`,
    `Ingredient lines:\n${lines.map((line, index) => `${index + 1}. ${line}`).join('\n')}`,
  ].join('\n\n')
  return askAi({ name: 'ingredients', instructions: INSTRUCTIONS, text, schema }, (reply) => {
    if (typeof reply !== 'object' || reply === null) throw new Error('Reply was not an object')
    const answers = new Map<string, Answer>()
    lines.forEach((line, index) => {
      const answer = readAnswer((reply as Record<string, unknown>)[index + 1], units)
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

/** Every amount in the line that can be given in `unit` exactly, the main one first. */
function findAmounts(line: string, parsed: ParsedIngredient, unit: string): number[] {
  const amounts = [convert(parsed.quantity, parsed.unit || PIECE, unit)]
  if (scaleOf(unit)) {
    for (const [, times, measure] of line.replace(/×/g, 'x').matchAll(MEASURE)) {
      const found = parseIngredient(`${measure} thing`)
      if (found.unit) amounts.push(convert(found.quantity * Number(times ?? 1), found.unit, unit))
    }
  }
  return [...new Set(amounts)].filter((amount) => amount !== null)
}

/**
 * The line's amount, in the product's usual unit if possible, or else the
 * model's choice. The unit decides which amount counts: stock is measured in
 * ml, so "1 stock pot, mixed with 400ml water" is 400 ml.
 * Null means the parsed line is a better bet.
 */
function chooseAmount(line: string, parsed: ParsedIngredient, answer: Answer | undefined, usualUnit: string | undefined): { quantity: number; unit: string; note: string } | null {
  for (const unit of [usualUnit, answer?.unit]) {
    if (!unit) continue
    const amounts = findAmounts(line, parsed, unit)
    // The model picks between amounts, but doesn't get to make one up.
    if (answer?.unit === unit && amounts.includes(answer.quantity)) return { quantity: answer.quantity, unit, note: '' }
    const isMainAmount = convert(parsed.quantity, parsed.unit || PIECE, unit) !== null
    if (isMainAmount || amounts.length === 1) return { quantity: amounts[0]!, unit, note: '' }
  }

  // Going between weight and volume depends on the food, and models just copy the number.
  if (!answer || !answer.quantity || scaleOf(parsed.unit)) return null
  // "1 tin" as 400 ml is the model's assumption, so show what it was.
  return { quantity: answer.quantity, unit: answer.unit, note: parsed.unit ? `${parsed.quantity} ${parsed.unit}` : '' }
}

/** The model's amount for a line that doesn't have one, if it's in a unit that makes sense. */
function estimateAmount(parsed: ParsedIngredient, answer: Answer | undefined, usualUnit: string | undefined): { quantity: number; unit: string; note: string } | null {
  if (!answer || !answer.quantity) return null
  const unit = usualUnit ?? answer.unit
  const quantity = convert(answer.quantity, answer.unit, unit)
  return quantity === null ? null : { quantity, unit, note: parsed.unit }
}

/** Never fails: without an AI, lines are read by rules, and only matched to products of the same name. */
export async function matchProducts(lines: string[], household: Household, log: AiLog, calls?: AiCall[]): Promise<RecipeIngredientInput[]> {
  const sorted = [...household.products].sort((a, b) => b.uses - a.uses)
  const byKey = new Map([...sorted].reverse().map((entry) => [toKey(entry.product), entry]))

  // "2 tsp paprika" needs no thought if that's the usual name and unit is a sum away.
  const isClear = ({ product, quantity, unit, note }: ParsedIngredient) => {
    const same = byKey.get(toKey(product))
    return same !== undefined && same.uses >= WELL_USED && !/\d/.test(note) && convert(quantity, unit || PIECE, same.unit) !== null
  }
  const unclear = [...new Set(lines)].filter((line) => !isClear(parseIngredient(line)))
  let answers = new Map<string, Answer>()
  if (unclear.length > 0 && isAiEnabled()) {
    try {
      answers = await askAboutLines(unclear, { ...household, products: sorted }, log, calls)
    } catch (err) {
      log(err, 'Matching ingredients to known products failed')
    }
  }

  return lines.map((line) => {
    const parsed = parseIngredient(line)
    const answer = answers.get(line)
    const suggested = answer?.product ? byKey.get(toKey(answer.product)) : undefined
    const refused = suggested && (isOtherColour(parsed.product, suggested.product) || isOtherForm(parsed.product, suggested.product))
    const match = (refused ? undefined : suggested) ?? byKey.get(toKey(parsed.product))
    // Not on the list, so it's a new product, by the model's name for it if it gave one.
    const product = match?.product ?? ((!refused && answer?.product) || parsed.product)

    // With only a pinch, or no amount at all, there's nothing to check the model's
    // estimate against. toUsualAmount has a typical amount if it didn't give one.
    const isVague = VAGUE_UNITS.includes(parsed.unit) || (!parsed.unit && parsed.quantity === 1 && !/\d/.test(line))
    const trusted = refused ? undefined : answer
    const amount = isVague ? estimateAmount(parsed, trusted, match?.unit) : chooseAmount(line, parsed, trusted, match?.unit)
    const usual = amount
      ? { ...parsed, ...amount, note: joinNotes(amount.note, parsed.note) }
      : match ? toUsualAmount(parsed, match) : parsed
    // The steps still use the recipe's own word, so keep it in sight.
    const renamed = toKey(product) !== toKey(parsed.product)
    return { ...usual, product, note: joinNotes(usual.note, renamed ? parsed.product : '') }
  })
}
