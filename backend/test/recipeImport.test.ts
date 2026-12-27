import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, test } from 'node:test'
import type { AiCall } from '../../shared/recipe.ts'
import { MAX_TEXT_LENGTH, findLink, trimPageText } from '../src/lib/recipeImport/index.ts'
import { ImportError } from '../src/lib/recipeImport/errors.ts'
import { readRecipePage } from '../src/lib/recipeImport/page.ts'
import { parseRecipeText, toRecipeText } from '../src/lib/recipeImport/parseText.ts'
import { isPublicAddress, safeFetch } from '../src/lib/recipeImport/safeFetch.ts'

const PAGE_URL = new URL('https://example.com/recipes/soup')
const page = (jsonLd: unknown, body = '') =>
  `<html><head><meta property="og:image" content="/social.jpg"><script type="application/ld+json">${JSON.stringify(jsonLd)}</script></head><body>${body}</body></html>`

test('reads a schema.org recipe nested in @graph', () => {
  const { recipe, photoUrl } = readRecipePage(page({
    '@graph': [{ '@type': 'WebPage' }, {
      '@type': ['Recipe', 'NewsArticle'],
      name: 'Mac &amp; cheese',
      description: '<p>Creamy.</p>',
      recipeYield: ['4', '4 servings'],
      image: [{ '@type': 'ImageObject', url: '/mac.jpg' }],
      recipeIngredient: ['200g macaroni', '&frac12; tsp salt'],
      recipeInstructions: [
        { '@type': 'HowToSection', name: 'Pasta', itemListElement: [{ '@type': 'HowToStep', text: 'Boil it.' }] },
        { '@type': 'HowToStep', text: 'Add cheese.' },
      ],
    }],
  }), PAGE_URL)
  assert.deepEqual(recipe, {
    name: 'Mac & cheese',
    description: 'Creamy.',
    servings: 4,
    steps: 'Pasta\n\nBoil it.\n\nAdd cheese.',
    ingredients: ['200g macaroni', '½ tsp salt'],
  })
  assert.equal(photoUrl, 'https://example.com/mac.jpg')
})

test('falls back to page text when there is no usable structured data', () => {
  const result = readRecipePage(page({ '@type': 'Recipe', name: 'Empty' }, '<nav>Menu</nav><h1>Soup</h1><ul><li>1 <b>leek</b></li></ul><style>x{}</style>'), PAGE_URL)
  assert.equal(result.recipe, null)
  assert.equal(result.text, 'Soup\n1 leek')
  assert.equal(result.photoUrl, 'https://example.com/social.jpg')
})

test('survives malformed structured data', () => {
  assert.equal(readRecipePage('<script type="application/ld+json">{oops</script><p>Hi', PAGE_URL).text, 'Hi')
})

test('tells links apart from recipe text', () => {
  assert.equal(findLink(' https://example.com/a '), 'https://example.com/a')
  assert.equal(findLink('Look at this! https://example.com/a?b=1.'), 'https://example.com/a?b=1')
  assert.equal(findLink('www.example.com/soup'), 'https://www.example.com/soup')
  assert.equal(findLink(`Soup\n1 leek\n2 carrots\n1 onion\nBoil it all.\nFrom https://example.com/a`), null)
  assert.equal(findLink('1 leek and/or 2 carrots'), null)
})

test('trims long pages to the part around the ingredients', () => {
  const trimmed = trimPageText(`${'story '.repeat(10_000)}\nIngredients\n1 leek\n${'comment '.repeat(10_000)}`)
  assert.equal(trimmed.length, MAX_TEXT_LENGTH)
  assert.match(trimmed, /1 leek/)
})

test('recognises private addresses', () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fdaa::3', 'fe80::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', 'nonsense']) {
    assert.equal(isPublicAddress(address), false, address)
  }
  for (const address of ['1.1.1.1', '151.101.0.81', '2606:4700::1111']) assert.equal(isPublicAddress(address), true, address)
})

test('refuses to fetch private or unusual addresses', async () => {
  for (const url of ['http://127.0.0.1/', 'http://[::1]/', 'http://2130706433/', 'http://localhost/', 'http://1.1.1.1:22/', 'file:///etc/passwd', 'http://user:pw@example.com/', 'http://[::ffff:7f00:1]/']) {
    await assert.rejects(safeFetch(url, { accept: '*/*', maxBytes: 10 }), (err) => err instanceof ImportError && /can't be imported/.test(err.message), url)
  }
})

test('checks and tidies model output', () => {
  const recipe = toRecipeText({
    is_recipe: true, name: ' Soup ', description: null, servings: 0,
    ingredients: ['2 cloves garlic, minced', '0.5kg leeks', '', 7],
    steps: ['1. Chop.', 'Step 2: Boil for 20 minutes.', ''],
  })
  assert.deepEqual(recipe, {
    name: 'Soup', description: '', servings: 1, steps: 'Chop.\n\nBoil for 20 minutes.',
    ingredients: ['2 cloves garlic, minced', '0.5kg leeks'],
  })
  assert.throws(() => toRecipeText({ is_recipe: false }), ImportError)
})

const ENV_KEYS = ['OLLAMA_URL', 'MISTRAL_API_KEY', 'MISTRAL_URL', 'MISTRAL_MODEL', 'MISTRAL_REASONING_EFFORT', 'RECIPE_AI_ORDER']
afterEach(() => ENV_KEYS.forEach((key) => delete process.env[key]))

const REPLY = JSON.stringify({ is_recipe: true, name: 'Soup', description: '', servings: 2, ingredients: ['1 leek'], steps: ['Boil.'] })

const mistral: { finish: string; content: unknown } = { finish: 'stop', content: REPLY }

/** Stands in for both AI services, recording the requests it gets. */
async function withFakeAi(ollamaStatus: number, run: (base: string, requests: { url: string; headers: Record<string, unknown>; body: any }[]) => Promise<void>) {
  const requests: { url: string; headers: Record<string, unknown>; body: any }[] = []
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    requests.push({ url: request.url!, headers: request.headers, body: JSON.parse(body) })
    if (request.url === '/api/chat') {
      response.writeHead(ollamaStatus)
      response.end(JSON.stringify({ message: { content: REPLY }, done: true, done_reason: 'stop' }))
    } else {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ choices: [{ index: 0, finish_reason: mistral.finish, message: { role: 'assistant', content: mistral.content } }] }))
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests)
  } finally {
    server.close()
  }
}

test('uses Ollama first', async () => {
  await withFakeAi(200, async (base, requests) => {
    Object.assign(process.env, { OLLAMA_URL: base, MISTRAL_API_KEY: 'k', MISTRAL_URL: base })
    assert.equal((await parseRecipeText('soup', () => {})).name, 'Soup')
    assert.deepEqual(requests.map((r) => r.url), ['/api/chat'])
    assert.equal(requests[0]!.body.model, 'ministral-3:8b')
  })
})

test('falls back to Mistral when Ollama fails', async () => {
  await withFakeAi(530, async (base, requests) => {
    Object.assign(process.env, { OLLAMA_URL: base, MISTRAL_API_KEY: 'k', MISTRAL_URL: base })
    const calls: AiCall[] = []
    assert.equal((await parseRecipeText('soup', () => {}, calls)).name, 'Soup')
    assert.deepEqual(calls.map((call) => [call.provider, Boolean(call.reply), /530/.test(call.error ?? '')]), [['ollama', false, true], ['mistral', true, false]])
    assert.match(calls[1]!.prompt, /soup$/)
    assert.deepEqual(requests.map((r) => r.url), ['/api/chat', '/v1/chat/completions'])
    const { headers, body } = requests[1]!
    assert.equal(headers.authorization, 'Bearer k')
    assert.equal(body.model, 'mistral-5-nano')
    assert.equal(body.response_format.json_schema.strict, true)
    assert.ok(body.response_format.json_schema.schema.properties.ingredients)
  })
})

test('only sends Mistral settings the model accepts', async () => {
  await withFakeAi(200, async (base, requests) => {
    Object.assign(process.env, { MISTRAL_API_KEY: 'k', MISTRAL_URL: base })
    const settings = async (model: string, effort = '') => {
      Object.assign(process.env, { MISTRAL_MODEL: model, MISTRAL_REASONING_EFFORT: effort })
      await parseRecipeText('soup', () => {})
      const { temperature, reasoning_effort } = requests[requests.length - 1]!.body
      return [temperature, reasoning_effort]
    }
    assert.deepEqual(await settings('mistral-5-nano'), [undefined, undefined])
    assert.deepEqual(await settings('mistral-5-nano', 'low'), [undefined, 'low'])
    assert.deepEqual(await settings('mistral-small-latest'), [0, 'none'])
    assert.deepEqual(await settings('ministral-8b-latest'), [0, undefined])
  })
})

test('reads a chunked Mistral reply and refuses a cut-off one', async (t) => {
  t.after(() => Object.assign(mistral, { finish: 'stop', content: REPLY }))
  await withFakeAi(200, async (base) => {
    Object.assign(process.env, { MISTRAL_API_KEY: 'k', MISTRAL_URL: base })
    mistral.content = [{ type: 'thinking', thinking: [{ type: 'text', text: 'hm' }] }, { type: 'text', text: REPLY }]
    assert.equal((await parseRecipeText('soup', () => {})).name, 'Soup')
    mistral.finish = 'length'
    await assert.rejects(parseRecipeText('soup', () => {}), /isn't available/)
  })
})

test('explains itself when no AI is configured', async () => {
  await assert.rejects(parseRecipeText('soup', () => {}), /isn't set up/)
})
