import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseIngredient, parseIngredientLines } from '../../shared/ingredientParser.ts'

// [line, quantity, unit, product, note]
const CASES: [string, number, string, string, string][] = [
  ['1 aubergine', 1, '', 'aubergine', ''],
  ['1tsp flour', 1, 'tsp', 'flour', ''],
  ['aubergine', 1, '', 'aubergine', ''],
  ['2 cloves garlic, minced', 2, '', 'garlic cloves', 'minced'],
  ['3 cloves', 3, '', 'cloves', ''],
  ['200g plain flour', 200, 'gram', 'plain flour', ''],
  ['1.5 kg potatoes, peeled', 1500, 'gram', 'potatoes', 'peeled'],
  ['1 litre vegetable stock', 1000, 'ml', 'vegetable stock', ''],
  ['1 1/2 cups milk', 1.5, 'cup', 'milk', ''],
  ['1½ tbsp olive oil', 1.5, 'tbsp', 'olive oil', ''],
  ['½ tsp. salt', 0.5, 'tsp', 'salt', ''],
  ['1/4 cup of sugar', 0.25, 'cup', 'sugar', ''],
  ['2-3 carrots', 3, '', 'carrots', '2-3'],
  ['2 to 3 tbsp soy sauce', 3, 'tbsp', 'soy sauce', '2-3'],
  ['2 x 400g tins chopped tomatoes', 2, 'tin', 'chopped tomatoes', '400g each'],
  ['400g tin chickpeas, drained', 1, 'tin', 'chickpeas', '400g, drained'],
  ['1 (14 oz) can coconut milk', 1, 'tin', 'coconut milk', '14 oz'],
  ['200g/7oz caster sugar', 200, 'gram', 'caster sugar', ''],
  ['100g (4oz) butter', 100, 'gram', 'butter', '4oz'],
  ['1 large onion, finely chopped', 1, '', 'onion', 'large, finely chopped'],
  ['a pinch of salt', 1, 'pinch', 'salt', ''],
  ['an onion', 1, '', 'onion', ''],
  ['half a lemon', 0.5, '', 'lemon', ''],
  ['1 heaped tsp cumin', 1, 'tsp', 'cumin', 'heaped'],
  ['salt and pepper, to taste', 1, '', 'salt and pepper', 'to taste'],
  ['olive oil for frying', 1, '', 'olive oil', 'for frying'],
  ['• 1,000 g rice', 1000, 'gram', 'rice', ''],
  ['1,5 dl cream', 1.5, '', 'dl cream', ''],
  ['2 T butter', 2, 'tbsp', 'butter', ''],
  ['a good glug of olive oil', 1, '', 'olive oil', 'good glug'],
  ['2 big handfuls spinach', 2, 'handful', 'spinach', 'big'],
  ['850ml-1.2 litres vegetable stock', 1200, 'ml', 'vegetable stock', ''],
  ['142ml carton whipping cream', 1, 'carton', 'whipping cream', '142 ml'],
  ['250ml/8½fl oz milk', 250, 'ml', 'milk', ''],
  ['850ml-1.2 litres/1.5-2pts light chicken stock', 1200, 'ml', 'light chicken stock', ''],
  ['2 tbsp ghee ((Note 1, or 1 tbsp oil (15ml)))', 2, 'tbsp', 'ghee', '15ml, Note 1, or 1 tbsp oil'],
  ['6 garlic cloves (, finely chopped)', 6, '', 'garlic cloves', 'finely chopped'],
  ['Pinch cayenne pepper, optional', 1, 'pinch', 'cayenne pepper', 'optional'],
  ['2 eggs ($0.42)', 2, '', 'eggs', ''],
  ['450g potatoes peeled and cut into 1cm pieces', 450, 'gram', 'potatoes', 'peeled and cut into 1cm pieces'],
  ['1 onion finely chopped', 1, '', 'onion', 'finely chopped'],
  ['1 tin fire-roasted crushed tomatoes', 1, 'tin', 'fire-roasted crushed tomatoes', ''],
  ['2 tbsp finely chopped chives', 2, 'tbsp', 'chives', 'finely chopped'],
  // Words that merely start like a unit or a number.
  ['1 gherkin', 1, '', 'gherkin', ''],
  ['2 canned peaches', 2, '', 'canned peaches', ''],
  ['tender broccoli', 1, '', 'tender broccoli', ''],
  ['constructor', 1, '', 'constructor', ''],
  ['self-raising flour', 1, '', 'self-raising flour', ''],
  ['250', 1, '', '250', ''],
]

for (const [line, quantity, unit, product, note] of CASES) {
  test(`parses "${line}"`, () => {
    assert.deepEqual(parseIngredient(line), { quantity, unit, product, note })
  })
}

test('splits a pasted list into one ingredient per line', () => {
  assert.deepEqual(parseIngredientLines('1 egg\n\n 2 tsp salt \r\n').map((i) => i.product), ['egg', 'salt'])
})
