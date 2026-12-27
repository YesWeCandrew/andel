import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, test } from 'node:test'
import { matchProducts, toUsualAmount } from '../src/lib/recipeImport/matchProducts.ts'
import type { KnownProduct } from '../src/lib/recipeImport/matchProducts.ts'
import { summariseUses } from '../src/lib/knownProducts.ts'

const known = (product: string, uses: number, unit: string, quantity: number): KnownProduct => ({ product, uses, unit, quantity })
const SALT = known('Salt', 32, 'ml', 5)
const KNOWN = [known('Eggplant', 2, 'piece', 2), SALT, known('Tomato', 6, 'piece', 2), known('Aubergine', 5, 'piece', 1), known('Green Chilli', 3, 'piece', 1), known('Cherry Tomatoes', 3, 'gram', 200)]
const recipe = (...ingredients: [string, number, string, string?][]) => ({
  name: 'Test', ingredients: ingredients.map(([product, quantity, unit, note = '']) => ({ product, quantity, unit, note })),
})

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

test('matches names and plurals without an AI', async () => {
  const result = await matchProducts(recipe(['tomatoes', 3, '', 'large'], ['leek', 1, '']), KNOWN, () => {})
  assert.deepEqual(result.ingredients, [
    { product: 'Tomato', quantity: 3, unit: 'piece', note: 'large' },
    { product: 'leek', quantity: 1, unit: '', note: '' },
  ])
})

test('uses the AI for synonyms, and checks its answers', async () => {
  const reply = { eggplant: 'Aubergine', 'sea salt': 'salt', 'red chilli': 'Green Chilli', 'brown tomatoes': 'Cherry Tomatoes', leek: 'Unicorn', saffron: '' }
  await withReply(reply, async (bodies) => {
    const result = await matchProducts(recipe(['Salt', 1, 'tsp'], ['eggplant', 2, ''], ['sea salt', 1, 'pinch'], ['red chilli', 1, ''], ['brown tomatoes', 1, ''], ['leek', 1, ''], ['saffron', 1, '']), KNOWN, () => {})
    assert.deepEqual(result.ingredients!.map((i) => [i.product, i.quantity, i.unit, i.note]), [
      ['Salt', 5, 'ml', ''], ['Aubergine', 2, 'piece', 'eggplant'], ['Salt', 5, 'ml', 'pinch, sea salt'],
      ['red chilli', 1, '', ''], ['brown tomatoes', 1, '', ''], ['leek', 1, '', ''], ['saffron', 1, '', ''],
    ])
    // Salt is well used, so there was nothing to ask about it. The most used come first.
    assert.deepEqual(bodies[0].response_format.json_schema.schema.required, ['eggplant', 'sea salt', 'red chilli', 'brown tomatoes', 'leek', 'saffron'])
    assert.match(bodies[0].messages[1].content, /^Products:\nSalt\nTomato\nAubergine\n/)
  })
})

test('refuses a different form of the same food', async () => {
  const products = [known('Lemon Juice', 4, 'ml', 15), known('Lime', 6, 'piece', 1), known('Tomato Paste', 9, 'ml', 30), known('Coriander', 8, 'ml', 15), known('Chili Flakes', 4, 'ml', 3)]
  const answers = { 'lime juice': 'Lemon Juice', 'fresh lime juice': 'Lime', 'fresh lemon juice': 'Lemon Juice', 'tomato puree': 'Tomato Paste', 'crushed tomato': 'Tomato Paste', 'coriander powder': 'Coriander', 'red pepper flakes': 'Chili Flakes' }
  await withReply(answers, async () => {
    const result = await matchProducts(recipe(...Object.keys(answers).map((name): [string, number, string] => [name, 1, 'tbsp'])), products, () => {})
    assert.deepEqual(result.ingredients!.map((i) => i.product), ['lime juice', 'fresh lime juice', 'Lemon Juice', 'Tomato Paste', 'crushed tomato', 'coriander powder', 'Chili Flakes'])
  })
})

test('still imports when matching fails', async () => {
  const logged: string[] = []
  await withReply('nonsense', async () => {
    const result = await matchProducts(recipe(['eggplant', 1, '']), KNOWN, (_err, message) => logged.push(message))
    assert.equal(result.ingredients![0]!.product, 'Eggplant')
  })
  assert.ok(logged.length > 0)
})
