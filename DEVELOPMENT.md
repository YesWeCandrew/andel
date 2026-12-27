# DEVELOPMENT

# Backend

## Drizzle migrations

Schema changes are tracked as committed migration files, not applied ad hoc — this is what lets production upgrades happen without losing data.

To change the schema:

1. Edit `backend/src/schema.ts`.
2. Run `npm run db:generate` (from `backend/`) — diffs your schema against the last committed snapshot and writes a new file under `backend/drizzle/`.
3. **Review the generated SQL** in `backend/drizzle/`, especially for renames, drops, or type changes — drizzle-kit's diff can be ambiguous or destructive for anything beyond adding a nullable column.
4. Commit `schema.ts` together with everything drizzle-kit just generated under `backend/drizzle/` (`.sql` files *and* `meta/`) in the same commit — they must never drift apart. `meta/` holds the schema snapshots drizzle-kit diffs against next time; without it, the next `db:generate` can't compute a correct diff.
5. Run `npm run db:migrate` to apply it locally.

Do **not** use `drizzle-kit push` against a database with real data — it recomputes schema live against the DB and can be lossy on divergence. It's fine for quick prototyping against a throwaway local DB, but the generate → review → migrate flow above is what's used for anything that matters.

## Running locally without Docker

Requires Node 24+ (used for its built-in TypeScript support — the backend runs `.ts` files directly, no build step) and npm.

**Backend** (from `backend/`):
```
npm install
npm run db:migrate   # applies any pending migrations to backend/db/db.db
npm run dev           # starts Fastify on :3000
```

**Frontend** (from `frontend/`, in a separate terminal):
```
npm install
npm run dev            # starts Vite on :5173, proxying /todo etc. to :3000
```

Open `http://localhost:5173` — the Vite dev server proxies API calls to the backend (see `frontend/vite.config.ts`), so both need to be running together. This is the standard day-to-day dev loop; Docker (below) is for testing the production build/packaging, not for iterating on code.

## Docker (local)

```
docker compose up --build
```

Runs the whole app (backend serving the built frontend) in one container, with a named volume (`db-data`) so the SQLite file persists across rebuilds/restarts. Migrations run automatically at container startup, before the server starts.

## Authentication

Every URL (API, uploads and the frontend) is behind a single shared password, read from the `APP_PASSWORD` env var (see `backend/src/lib/auth.ts`). The browser's native Basic auth prompt is shown once; a successful login sets a signed, 180 day long cookie so the prompt doesn't come back (iOS home-screen apps don't reliably keep Basic auth credentials).

- **Production:** set it as a Fly runtime secret — `fly secrets set APP_PASSWORD='...'`. The server refuses to start in production without it.
- **Locking everyone out:** set a new password. The cookie is signed with the password, so every existing session is invalidated immediately.
- **Local dev:** leave `APP_PASSWORD` unset to disable auth, or set it (e.g. `APP_PASSWORD=test npm run dev`) to try the flow. `docker compose` defaults it to `password`.

## Tests

```
cd backend && npm test
```

Covers the ingredient parser, reading recipe pages, the AI fallback order and the checks on imported links. No network or AI service is needed.

## Recipe import

The new recipe form takes a link or pasted text and pre-fills itself. Nothing is saved until you press Save.

- **Links** are read from the page's schema.org recipe data when it has any, which needs no AI.
- **Text, and pages without that data**, go to an AI model. The model only picks out the parts of the recipe, copying each ingredient line as written.

Each AI provider is on when its variable is set. They're tried in order until one works, and with neither set, links to most recipe sites still import.

| Variable | Purpose |
|---|---|
| `OLLAMA_URL` | Turns on Ollama, e.g. `http://localhost:11434` |
| `OLLAMA_MODEL` | Defaults to `ministral-3:8b` |
| `MISTRAL_API_KEY` | Turns on Mistral's API |
| `MISTRAL_MODEL` | Defaults to `mistral-5-nano` |
| `MISTRAL_REASONING_EFFORT` | How much the model thinks first, if it lets you choose. Defaults to `none` for Mistral Small, and the model's own default otherwise |
| `RECIPE_AI_ORDER` | Defaults to `ollama,mistral` |

- **On the same machine as Ollama:** `OLLAMA_URL=http://localhost:11434 npm run dev` (from `backend/`).
- **Anywhere else, including Fly:** use Mistral. In production, `fly secrets set MISTRAL_API_KEY='...'` (this restarts the app).

Everything sent to the AI, and its reply, is printed in the backend's output (`fly logs` in production) and in the browser's console. API keys aren't.

### Matching products

Each ingredient line is then turned into a product, quantity and unit that fit what's already used. This runs for links too. The AI gets the full lines, plus the products used in at least two recipes and each one's most common unit, and every available unit, so "2 eggplants" can become 2 Aubergine. Lines that are already clear, such as "2 tsp paprika", skip the AI.

`matchProducts.ts` checks the answers:

- The product's usual unit decides which amount in the line counts: stock is measured in ml, so "1 stock pot, mixed with 400ml water" is 400 ml.
- The AI can choose between the amounts in a line, but plain conversions are redone in code, and weight is never turned into volume.
- An ingredient that isn't on the list becomes a new product, under the AI's name for it.
- For a pinch, a handful or no amount, the AI's estimate is used, or the product's middle amount if it doesn't give one.
- If an answer doesn't hold up, or there's no AI, the line is read by `shared/ingredientParser.ts` and matched by name.

The recipe's own wording is kept in the note.

### Export and import files

The Export button on the recipes page saves every recipe to a JSON file, the one on a recipe's own page saves just that recipe, and Import adds recipes from one. Recipes whose name already exists are skipped. **Photos aren't included**, so this isn't a full backup.

```json
{
  "recipes": [
    {
      "name": "Leek soup",
      "description": "Warming",
      "servings": 4,
      "ingredients": [{ "product": "leeks", "quantity": 2, "unit": "", "note": "sliced" }],
      "steps": "Chop.\n\nBoil."
    }
  ]
}
```

Only `name`, and each ingredient's `product`, are required.

## Weather

The home screen shows London's weather from [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). It needs no API key, and the backend caches it for 10 minutes. The location is set in `backend/src/lib/weather.ts`.

## Deploying (Fly.io)

```
fly deploy
```

Rebuilds the image and replaces the running machine. On startup, the container runs pending migrations from `backend/drizzle/` against the Fly volume (`/data`), then starts the server — so only the new commit's schema changes apply, and existing rows are untouched.
