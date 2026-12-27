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
- **Text, and pages without that data**, go to an AI model. The model only picks out the parts of the recipe; amounts and units are split by `shared/ingredientParser.ts`, the same code behind the form's quick-add box.

Each AI provider is on when its variable is set. They're tried in order until one works, and with neither set, links to most recipe sites still import.

| Variable | Purpose |
|---|---|
| `OLLAMA_URL` | Turns on Ollama, e.g. `http://localhost:11434` |
| `OLLAMA_MODEL` | Defaults to `ministral-3:8b` |
| `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET` | Cloudflare Access service token, sent with Ollama requests |
| `MISTRAL_API_KEY` | Turns on Mistral's API |
| `MISTRAL_MODEL` | Defaults to `mistral-small-latest` |
| `RECIPE_AI_ORDER` | Defaults to `ollama,mistral` |

Locally: `OLLAMA_URL=http://localhost:11434 npm run dev` (from `backend/`).

### Matching products

Ingredients are then lined up with the products used in at least two recipes, so "eggplant" becomes "Aubergine" if that's the usual name. This runs for links too. The AI is sent those product names and says which is the same thing; without an AI, only matching names and plurals are found. The recipe's own word is kept in the ingredient's note.

Amounts are then put in the product's most common unit by `matchProducts.ts`, not the AI: "1 tsp salt" becomes 5 ml. A pinch, a handful or no amount at all becomes the product's middle amount. Anything that can't be converted exactly, such as cups to grams, is left alone.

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

### Connecting production to Ollama on the Mac mini

1. Install the connector: `brew install cloudflared`.
2. In the Cloudflare Zero Trust dashboard, create a tunnel for the Mac mini and run the install command it gives you, so it starts with the machine.
3. **Before adding a hostname**, create a service token (Access → Service credentials) and a self-hosted Access application for the hostname you'll use, e.g. `ollama.example.com`. Give it one policy, with the action **Service Auth**, that includes that token. Ollama has no login of its own, so without this anyone could use it.
4. Add the hostname to the tunnel, pointing at `http://localhost:11434`. Under its HTTP settings, set **HTTP Host Header** to `localhost:11434`, as Ollama rejects other host names.
5. Check it. The first command should be refused or redirected to a login, and the second should list your models:
   ```
   curl -i https://ollama.example.com/api/tags
   curl -H "CF-Access-Client-Id: ..." -H "CF-Access-Client-Secret: ..." https://ollama.example.com/api/tags
   ```
6. Set the secrets (this restarts the app):
   ```
   fly secrets set OLLAMA_URL='https://ollama.example.com' CF_ACCESS_CLIENT_ID='...' CF_ACCESS_CLIENT_SECRET='...' MISTRAL_API_KEY='...'
   ```

The Mac mini has to be awake to answer. When it isn't, imports use Mistral.

## Weather

The home screen shows London's weather from [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). It needs no API key, and the backend caches it for 10 minutes. The location is set in `backend/src/lib/weather.ts`.

## Deploying (Fly.io)

```
fly deploy
```

Rebuilds the image and replaces the running machine. On startup, the container runs pending migrations from `backend/drizzle/` against the Fly volume (`/data`), then starts the server — so only the new commit's schema changes apply, and existing rows are untouched.
