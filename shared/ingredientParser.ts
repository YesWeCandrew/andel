// Turns a line someone would naturally write ("1 tsp flour", "2 cloves garlic,
// minced") into the app's product/quantity/unit/note shape. Plain rules, no
// LLM: it backs the recipe form's quick-add box, and the backend uses it for
// recipe sites whose structured data lists ingredients as lines of text.
//
// It's deliberately rudimentary. Anything it can't make sense of ends up in
// `product` untouched, for the user to correct in the form.

export interface ParsedIngredient {
  product: string
  quantity: number
  /** Blank means "piece" (see VISION.md). */
  unit: string
  note: string
}

// Spellings on the right are read as the unit on the left. The first five are
// the app's default units, so parsed ingredients merge with existing ones.
const UNIT_SPELLINGS: Record<string, string[]> = {
  gram: ['g', 'gr', 'gram', 'grams', 'gramme', 'grammes'],
  ml: ['ml', 'mls', 'millilitre', 'millilitres', 'milliliter', 'milliliters'],
  tsp: ['tsp', 'tsps', 'teaspoon', 'teaspoons'],
  tbsp: ['tbsp', 'tbsps', 'tbs', 'tblsp', 'tablespoon', 'tablespoons'],
  cup: ['cup', 'cups'],
  oz: ['oz', 'ounce', 'ounces'],
  lb: ['lb', 'lbs', 'pound', 'pounds'],
  pint: ['pint', 'pints', 'pt', 'pts'],
  pinch: ['pinch', 'pinches'],
  handful: ['handful', 'handfuls'],
  bunch: ['bunch', 'bunches'],
  slice: ['slice', 'slices'],
  pack: ['pack', 'packs', 'packet', 'packets', 'package', 'packages', 'pkg'],
  tin: ['tin', 'tins', 'can', 'cans'],
  jar: ['jar', 'jars'],
  carton: ['carton', 'cartons'],
  '': ['piece', 'pieces'],
}

// Converted on the way in, so "1 kg" and "500 g" of something can be added up.
const CONVERTED_UNITS: Record<string, { unit: string; factor: number }> = {
  kg: { unit: 'gram', factor: 1000 },
  kgs: { unit: 'gram', factor: 1000 },
  kilo: { unit: 'gram', factor: 1000 },
  kilos: { unit: 'gram', factor: 1000 },
  kilogram: { unit: 'gram', factor: 1000 },
  kilograms: { unit: 'gram', factor: 1000 },
  l: { unit: 'ml', factor: 1000 },
  litre: { unit: 'ml', factor: 1000 },
  litres: { unit: 'ml', factor: 1000 },
  liter: { unit: 'ml', factor: 1000 },
  liters: { unit: 'ml', factor: 1000 },
  cl: { unit: 'ml', factor: 10 },
}

const UNITS_BY_SPELLING = new Map<string, { unit: string; factor: number }>()
for (const unit of Object.keys(UNIT_SPELLINGS)) {
  for (const spelling of UNIT_SPELLINGS[unit]!) UNITS_BY_SPELLING.set(spelling, { unit, factor: 1 })
}
for (const spelling of Object.keys(CONVERTED_UNITS)) UNITS_BY_SPELLING.set(spelling, CONVERTED_UNITS[spelling]!)

const FRACTIONS: Record<string, string> = {
  '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅕': '1/5',
  '⅖': '2/5', '⅗': '3/5', '⅘': '4/5', '⅙': '1/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8',
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, half: 0.5,
}

// Too vague to be worth a unit, so "a good glug of olive oil" is olive oil with a note.
const VAGUE_MEASURE = /^((?:(?:good|big|small|large|little|generous)\s+)?(?:glug|splash|drizzle|dash|knob|sprinkle|sprinkling|squeeze|dollop)(?:e?s)?)\s+(?:of\s+)?(?=\S)/i

// "1 1/2", "1/2", "1.5", "2" — mixed fractions first so they match whole.
const NUMBER = '(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:\\.\\d+)?|\\.\\d+)'
const LEADING_RANGE = new RegExp(`^(${NUMBER})\\s*([a-z]*)\\s*(?:-|\\bto\\s)\\s*(${NUMBER})(?![\\d/])\\s*`, 'i')
const LEADING_NUMBER = new RegExp(`^(${NUMBER})\\s*`)
// The "/8½fl oz" in "250ml/8½fl oz milk".
const OTHER_MEASURE = new RegExp(`^\\/\\s*${NUMBER}(?:\\s*-\\s*${NUMBER})?\\s*(?:fl\\.?\\s*)?[a-z]+\\.?(?:\\s+|$)`, 'i')
// "onion finely chopped", but not "crushed tomatoes" where it names the product.
const PREPARATION = /\s+((?:(?:finely|roughly|thinly|coarsely|freshly|lightly)\s+)?(?:peeled|chopped|sliced|diced|minced|grated|crushed|cut|drained|rinsed|melted|softened|beaten|halved|quartered|trimmed|deseeded)(?:\s+(?:and|into|in|the|to|lengthways)\b.*)?)$/i
const LEADING_PREPARATION = /^((?:finely|roughly|thinly|coarsely)\s+(?:chopped|sliced|diced|minced|grated|crushed))\s+(?=\S)/i
// The "400g" in "2 x 400g tins tomatoes".
const PACK_SIZE = /^(?:x\s*)?(\d+(?:\.\d+)?\s*-?\s*(?:g|kg|ml|l|oz|ounce|lb)\b)\s*/i

function round(value: number): number {
  return Math.round(value * 1000) / 1000
}

function toNumber(text: string): number {
  return text.trim().split(/\s+/).reduce((total, part) => {
    const [top, bottom] = part.split('/').map(Number)
    return total + (bottom === undefined ? top! : bottom === 0 ? 0 : top! / bottom)
  }, 0)
}

function normaliseText(line: string): string {
  return line
    .replace(/[\u00a0\u2009\u202f]/g, ' ')
    .replace(/[½⅓⅔¼¾⅕⅖⅗⅘⅙⅛⅜⅝⅞]/g, (char) => ` ${FRACTIONS[char]}`)
    .replace(/\u2044/g, '/')
    .replace(/[\u2012-\u2015]/g, '-')
    .replace(/(\d),(\d{3})(?!\d)/g, '$1$2')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/×/g, 'x')
    .replace(/^\s*(?:[-*•▢☐]\s*)+/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Reads a unit off the front of `text`, returning what's left after it. */
function takeUnit(text: string): { unit: string; factor: number; rest: string } | null {
  const match = /^([a-z]+)\.?(?=$|[\s,(/])\s*/i.exec(text)
  if (!match) return null
  // "T" and "t" are the one case where capitals carry meaning.
  const word = match[1]!
  const found = word === 'T' ? { unit: 'tbsp', factor: 1 }
    : word === 't' ? { unit: 'tsp', factor: 1 }
    : UNITS_BY_SPELLING.get(word.toLowerCase())
  return found ? { ...found, rest: text.slice(match[0].length) } : null
}

export function parseIngredient(line: string): ParsedIngredient {
  const original = line.trim()
  let rest = normaliseText(line)
  let quantity = 1
  let hasQuantity = false
  const notes: string[] = []

  const range = LEADING_RANGE.exec(rest)
  const number = LEADING_NUMBER.exec(rest)
  const word = /^(half an?|a half|a couple of|a few|[a-z]+)\s+/i.exec(rest)
  if (range) {
    // Buy enough for the larger amount, and keep the range visible.
    quantity = toNumber(range[3]!)
    // "850ml-1.2 litres" mixes units, so its numbers mean little on their own.
    if (!range[2]) notes.push(`${range[1]}-${range[3]}`)
    rest = rest.slice(range[0].length)
    hasQuantity = true
  } else if (number) {
    quantity = toNumber(number[1]!)
    rest = rest.slice(number[0].length)
    hasQuantity = true
  } else if (word) {
    const phrase = word[1]!.toLowerCase()
    const value = /half/.test(phrase) ? 0.5 : phrase === 'a couple of' ? 2 : phrase === 'a few' ? 3
      : Object.prototype.hasOwnProperty.call(NUMBER_WORDS, phrase) ? NUMBER_WORDS[phrase] : undefined
    if (value !== undefined) {
      quantity = value
      rest = rest.slice(word[0].length)
      hasQuantity = true
    }
  }

  let unit = ''
  // "Pinch of salt" has an amount, just not a number.
  const bareUnit = hasQuantity ? null : takeUnit(rest)
  if (bareUnit?.rest && ['pinch', 'handful', 'bunch'].includes(bareUnit.unit)) hasQuantity = true
  if (hasQuantity) {
    // "2 x 400g tins": the size describes each tin rather than the amount.
    const size = PACK_SIZE.exec(rest)
    if (size) {
      const afterSize = rest.slice(size[0].length)
      const container = takeUnit(afterSize)
      notes.push(`${size[1]} each`)
      unit = container?.unit ?? ''
      rest = container ? container.rest : afterSize
    } else {
      rest = rest.replace(/^x\s+/i, '')
      // "1 (14 oz) can tomatoes"
      const bracket = /^\(([^)]*)\)\s*/.exec(rest)
      const afterBracket = bracket ? rest.slice(bracket[0].length) : rest
      const adjective = /^(?:heaped|level|rounded|generous|scant|small|large|big|good)\s+/i.exec(afterBracket)
      const found = takeUnit(afterBracket)
        ?? (adjective ? takeUnit(afterBracket.slice(adjective[0].length)) : null)
      if (found) {
        quantity *= found.factor
        unit = found.unit
        rest = found.rest
        if (bracket) notes.push(bracket[1]!.trim())
        if (adjective) notes.push(adjective[0].trim().toLowerCase())
        // "400g tin tomatoes" — one tin, of that size.
        const container = unit === 'gram' || unit === 'ml' || unit === 'oz' ? takeUnit(rest) : null
        if (container && ['tin', 'jar', 'pack', 'carton'].includes(container.unit)) {
          notes.push(`${round(quantity)}${unit === 'gram' ? 'g' : ` ${unit}`}`)
          quantity = 1
          unit = container.unit
          rest = container.rest
        }
        // "200g/7oz flour", "1 cup / 240 ml milk" — keep the first measure.
        rest = rest.replace(OTHER_MEASURE, '')
      }
    }
    rest = rest.replace(/^of\s+/i, '')
    const vague = unit ? null : VAGUE_MEASURE.exec(rest)
    if (vague) {
      notes.push(vague[1]!.toLowerCase())
      rest = rest.slice(vague[0].length)
    }
  }

  // Asides in brackets, then anything after the first comma, become the note.
  // Innermost first, as some sites nest them.
  for (let before = ''; before !== rest;) {
    before = rest
    rest = rest.replace(/\s*\(([^()]*)\)/g, (_match, inside: string) => {
      notes.push(inside)
      return ''
    })
  }
  const comma = rest.search(/,|\s-\s/)
  if (comma > 0) {
    notes.push(rest.slice(comma).replace(/^[\s,-]+/, '').trim())
    rest = rest.slice(0, comma)
  }
  const trailing = /\s+((?:or )?to (?:taste|serve|garnish)|for (?:serving|garnish|frying))$/i.exec(rest)
  if (trailing) {
    notes.push(trailing[1]!)
    rest = rest.slice(0, trailing.index)
  }

  const leading = LEADING_PREPARATION.exec(rest)
  const preparation = PREPARATION.exec(rest)
  if (leading) {
    notes.push(leading[1]!)
    rest = rest.slice(leading[0].length)
  } else if (preparation) {
    notes.push(preparation[1]!)
    rest = rest.slice(0, preparation.index)
  }

  let product = rest.trim()
  if (hasQuantity && !unit) {
    const size = /^(small|medium|large|big)(?:-sized)?\s+(?=\S)/i.exec(product)
    if (size) {
      notes.unshift(size[1]!.toLowerCase())
      product = product.slice(size[0].length)
    }
    // A clove isn't a measure you'd pick from a list, so "2 cloves garlic" is
    // two "garlic cloves". Bare "cloves" is the spice.
    const clove = /^cloves?\s+(?:of\s+)?(\S.*)$/i.exec(product)
    if (clove) product = `${clove[1]} cloves`
  }

  if (!product) return { product: original, quantity: 1, unit: '', note: '' }
  const note = notes
    .map((part) => part.replace(/^[\s,]+|[\s,]+$/g, ''))
    // Some budget sites put each ingredient's price in brackets.
    .filter((part) => part && !/^[$£€][\d.]+$/.test(part))
    .join(', ')
  return { product, quantity: round(quantity) || 1, unit, note }
}

/** One ingredient per non-blank line, so a whole list can be pasted at once. */
export function parseIngredientLines(text: string): ParsedIngredient[] {
  return text.split(/\r?\n/).filter((line) => line.trim()).map(parseIngredient)
}
