import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, test } from 'node:test'
import type { RecipeIngredientInput } from '../../shared/recipe.ts'
import { matchProducts, toUsualAmount } from '../src/lib/recipeImport/matchProducts.ts'
import type { KnownProduct } from '../src/lib/recipeImport/matchProducts.ts'
import { summariseUses } from '../src/lib/knownProducts.ts'

const known = (product: string, uses: number, unit: string, quantity: number): KnownProduct => ({ product, uses, unit, quantity })
const SALT = known('Salt', 32, 'ml', 5)
const KNOWN = [known('Eggplant', 2, 'piece', 2), SALT, known('Tomato', 6, 'piece', 2), known('Aubergine', 5, 'piece', 1), known('Green Chilli', 3, 'piece', 1), known('Cherry Tomatoes', 3, 'gram', 200)]
const STOCK = known('Vegetable Stock', 10, 'ml', 400)
const UNITS = ['gram', 'ml', 'tsp', 'tbsp', 'cup', 'piece', 'pack', 'slice']
const match = (lines: string[], products: KnownProduct[], log: (err: unknown, message: string) => void = () => {}) => matchProducts(lines, { products, units: UNITS }, log)
const summary = (items: RecipeIngredientInput[]) => items.map((i) => [i.product, i.quantity, i.unit, i.note])

afterEach(() => { delete process.env.MISTRAL_API_KEY; delete process.env.MISTRAL_URL })

async function withReply(reply: unknown, run: (bodies: any[]) => Promise<void>) {
  const bodies: any[] = []
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    bodies.push(JSON.parse(body))
    response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(reply) } }] }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  Object.assign(process.env, { MISTRAL_API_KEY: 'k', MISTRAL_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })
  try { await run(bodies) } finally { server.close() }
}

test('finds how each product is usually measured, ignoring one-offs', () => {
  const use = (product: string, recipe_id: number, quantity: number, unit: string | null) => ({ product, recipe_id, quantity, unit })
  assert.deepEqual(summariseUses([
    use('Salt', 1, 20, 'ml'), use('Salt', 2, 5, 'ml'), use('Salt', 3, 2.5, 'ml'), use('Salt', 4, 1, 'tsp'),
    use('Halloumi', 1, 2, null), use('Halloumi', 2, 1, 'piece'), use('Halloumi', 3, 200, 'gram'),
    use('Port', 1, 45, 'ml'), use('Port', 1, 45, 'ml'),
  ]), [known('Salt', 4, 'ml', 5), known('Halloumi', 3, 'piece', 1)])
})

test('puts amounts in the usual unit only when that is exact', () => {
  const amount = (quantity: number, unit: string, note: string, usual: KnownProduct) => {
    const result = toUsualAmount({ product: 'x', quantity, unit, note }, usual)
    return [result.quantity, result.unit, result.note]
  }
  const butter = known('Butter', 10, 'gram', 30)
  assert.deepEqual(amount(0.5, 'tsp', '', SALT), [2.5, 'ml', ''])
  assert.deepEqual(amount(1, 'pinch', 'to taste', SALT), [5, 'ml', 'pinch, to taste'])
  assert.deepEqual(amount(1, '', '', SALT), [5, 'ml', ''])
  assert.deepEqual(amount(4, 'oz', '', butter), [113.4, 'gram', ''])
  assert.deepEqual(amount(2, '', '', known('Tomato', 6, 'piece', 2)), [2, 'piece', ''])
  assert.deepEqual(amount(1, 'cup', '', butter), [1, 'cup', ''])
  assert.deepEqual(amount(2, '', '', butter), [2, '', ''])
  assert.deepEqual(amount(1, '', '400g each', butter), [1, '', '400g each'])
})

test('reads lines by rules without an AI', async () => {
  assert.deepEqual(summary(await match(['3 large tomatoes', '1 leek', 'pinch of salt'], KNOWN)), [
    ['Tomato', 3, 'piece', 'large'], ['leek', 1, '', ''], ['Salt', 5, 'ml', 'pinch'],
  ])
})

test('takes the amount that is in the usual unit', async () => {
  const tofu = known('Tofu', 8, 'gram', 280)
  const lines = ['1 vegetable stock, mixed with 400ml boiling water', '1 block (280g) tofu', '2 x 200g tofu', '1 kg tofu', '2 tofu, about 200g or 250g']
  const result = await match(lines.map((line) => line.replace('block (280g) tofu', '(280g) tofu')), [STOCK, tofu])
  assert.deepEqual(result.map((i) => [i.product, i.quantity, i.unit]), [
    ['Vegetable Stock', 400, 'ml'], ['Tofu', 280, 'gram'], ['Tofu', 400, 'gram'], ['Tofu', 1000, 'gram'], ['Tofu', 2, ''],
  ])
})

test('uses the AI for the product and amount', async () => {
  const reply = { 1: 'Aubergine | piece | 2', 2: 'Vegetable Stock | piece | 1', 3: 'Salt | ml | 1', 4: 'Balsamic vinegar | ml | 30', 5: 'Vegetable stock (ml) | ml | 500', 6: 'Cornflour | tablespoons | 1', 7: 'Bread | slices | 4' }
  await withReply(reply, async (bodies) => {
    const lines = ['1 tsp salt', '2 eggplants', '1 vegetable stock pot, mixed with 400ml boiling water', 'pinch of sea salt', '2 tbsp good balsamic vinegar', '1 carton veg stock', '100ml water mixed with 1 tbsp cornflour', '4 slices of bread']
    assert.deepEqual(summary(await match(lines, [...KNOWN, STOCK])), [
      ['Salt', 5, 'ml', ''],
      ['Aubergine', 2, 'piece', 'eggplants'],
      ['Vegetable Stock', 400, 'ml', 'mixed with 400ml boiling water, vegetable stock pot'],
      ['Salt', 1, 'ml', 'pinch, sea salt'],
      ['Balsamic vinegar', 30, 'ml', 'good balsamic vinegar'],
      ['Vegetable Stock', 500, 'ml', '1 carton, veg stock'],
      ['Cornflour', 1, 'tbsp', 'water mixed with 1 tbsp cornflour'],
      ['Bread', 4, 'slice', ''],
    ])
    // The first line is already clear, so it isn't asked about. The full lines are sent.
    assert.match(bodies[0].messages[1].content, /^Products:\nSalt \(ml\)\nVegetable Stock \(ml\)\n/)
    assert.match(bodies[0].messages[1].content, /Units:\ngram\nml\n[^]*Ingredient lines:\n1\. 2 eggplants\n2\. 1 vegetable stock pot, mixed with 400ml boiling water\n/)
  })
})

test("corrects or refuses answers the line doesn't support", async () => {
  const products = [...KNOWN, STOCK, known('Pumpkin', 4, 'gram', 900), known('Lemon Juice', 4, 'ml', 15), known('Rice', 7, 'ml', 300)]
  const answers: [string, string, unknown[]][] = [
    ['1kg peeled squash', 'Pumpkin | gram | 900', ['Pumpkin', 1000, 'gram', 'peeled squash']],
    ['500ml veg stock', 'Vegetable Stock | ml | 750', ['Vegetable Stock', 500, 'ml', 'veg stock']],
    ['300g long grain rice', 'Rice | ml | 300', ['Rice', 300, 'gram', 'long grain rice']],
    ['1 red chilli', 'Green Chilli | piece | 1', ['red chilli', 1, '', '']],
    ['1 tbsp lime juice', 'Lemon Juice | ml | 15', ['lime juice', 1, 'tbsp', '']],
    ['1 leek', 'none | piece | 7', ['leek', 1, 'piece', '']],
    ['2 swedes', 'gibberish', ['swedes', 2, '', '']],
  ]
  await withReply(Object.fromEntries(answers.map(([, reply], index) => [index + 1, reply])), async () => {
    assert.deepEqual(summary(await match(answers.map(([line]) => line), products)), answers.map(([, , expected]) => expected))
  })
})

test("uses the AI's estimate when the line has no amount", async () => {
  const products = [known('Olive oil', 24, 'ml', 30), known('Pepper', 17, 'ml', 2.5), SALT, known('Coriander', 8, 'ml', 15), known('Aubergine', 5, 'piece', 1), known('Paprika', 6, 'ml', 5)]
  const answers: [string, string, unknown[]][] = [
    ['Olive oil', 'Olive oil | ml | 15', ['Olive oil', 15, 'ml', '']],
    ['Black pepper', 'Pepper | tsp | 1', ['Pepper', 5, 'ml', 'Black pepper']],
    ['A handful of fresh coriander', 'Coriander | ml | 20', ['Coriander', 20, 'ml', 'handful, fresh coriander']],
    ['Pinch of salt', 'Salt | piece | 1', ['Salt', 5, 'ml', 'pinch']],
    ['Two eggplants', 'Aubergine | piece | 5', ['Aubergine', 2, 'piece', 'eggplants']],
    ['A tablespoon of smoky paprika', 'Paprika | ml | 5', ['Paprika', 15, 'ml', 'smoky paprika']],
  ]
  await withReply(Object.fromEntries(answers.map(([, reply], index) => [index + 1, reply])), async () => {
    assert.deepEqual(summary(await match(answers.map(([line]) => line), products)), answers.map(([, , expected]) => expected))
  })
})

test('still imports when the AI fails', async () => {
  const logged: string[] = []
  await withReply('nonsense', async () => {
    const [eggplant] = await match(['1 eggplant'], KNOWN, (_err, message) => logged.push(message))
    assert.equal(eggplant!.product, 'Eggplant')
  })
  assert.ok(logged.length > 0)
})
