import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RecipeFileError, readRecipeFile, recipeFileName } from '../src/lib/recipeFile.ts'
import { toCondition } from '../src/lib/weather.ts'

const SOUP = { name: 'Soup', description: 'Warm', servings: 2, ingredients: [{ product: 'leek', quantity: 1.5, unit: '', note: 'sliced' }], steps: 'Chop.\n\nBoil.' }

test('names a single recipe\'s file after it', () => {
  assert.equal(recipeFileName('Andy’s Crème "Brûlée" / 2'), 'andys-creme-brulee-2.json')
  assert.equal(recipeFileName('味噌汁'), 'recipe.json')
  assert.equal(recipeFileName(`${'a'.repeat(59)} long`), `${'a'.repeat(59)}.json`)
})

test('reads an export, a bare list or a single recipe', () => {
  for (const data of [{ recipes: [SOUP] }, [SOUP], SOUP]) assert.deepEqual(readRecipeFile(data), [SOUP])
})

test('fills in what a hand-written recipe leaves out', () => {
  assert.deepEqual(readRecipeFile([{ name: ' Toast ', ingredients: [{ product: 'bread' }] }]), [
    { name: 'Toast', description: '', servings: 1, ingredients: [{ product: 'bread', quantity: 1, unit: '' }], steps: '' },
  ])
})

test('says which recipe is wrong', () => {
  const cases: [unknown, RegExp][] = [
    ['text', /doesn't look like/], [null, /doesn't look like/], [{ todos: [] }, /doesn't look like/],
    [{ recipes: [] }, /no recipes/],
    [[SOUP, { servings: 2 }], /Recipe 2 is missing its "name"/],
    [[{ ...SOUP, servings: 'two' }], /"Soup": "servings"/],
    [[{ ...SOUP, steps: ['Chop'] }], /"Soup": "steps"/],
    [[{ ...SOUP, ingredients: [{ product: 'leek' }, { quantity: 2 }] }], /"Soup", ingredient 2 is missing/],
    [[{ ...SOUP, ingredients: [{ product: 'leek', quantity: '2' }] }], /"quantity" should be a number/],
  ]
  for (const [data, message] of cases) {
    assert.throws(() => readRecipeFile(data), (err) => err instanceof RecipeFileError && message.test(err.message), String(message))
  }
})

test('groups weather codes', () => {
  assert.deepEqual([0, 2, 3, 48, 53, 63, 65, 75, 80, 82, 86, 95].map(toCondition), [
    'clear', 'partly-cloudy', 'cloudy', 'fog', 'rain', 'rain', 'heavy-rain', 'snow', 'rain', 'heavy-rain', 'snow', 'thunderstorm',
  ])
})
