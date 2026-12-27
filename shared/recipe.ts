// Wire-format contract for the /recipes endpoints.
// Dates travel over JSON as ISO strings; the backend converts to/from Date at the DB boundary.
export interface RecipeIngredient {
  id: number
  product_id: number
  product: string
  unit_id: number | null
  unit: string | null
  quantity: number
  sort_order: number
  note: string | null
}

export interface Recipe {
  id: number
  name: string
  description: string | null
  steps: string | null
  servings: number
  photo_path: string | null
  created_on: string
  ingredients: RecipeIngredient[]
}

// The list/tile shape — skips ingredient quantity/unit detail (the card only
// shows name/photo/description), but keeps ingredient product names so the
// full-list search can match against them without a second round trip.
export interface RecipeSummary {
  id: number
  name: string
  description: string | null
  photo_path: string | null
  ingredientNames: string[]
}

export interface RecipeIngredientInput {
  product: string
  quantity: number
  unit?: string
  note?: string
}

export interface CreateRecipeInput {
  name: string
  description?: string
  steps?: string
  servings?: number
  ingredients: RecipeIngredientInput[]
}

export interface UpdateRecipeInput {
  name?: string
  description?: string
  steps?: string
  servings?: number
  ingredients?: RecipeIngredientInput[]
}

export interface AddRecipeIngredientToListInput {
  /** Already scaled to whatever servings the caller has selected. */
  quantity: number
}

export interface AddAllRecipeIngredientsToListInput {
  ingredients: { ingredientId: number; quantity: number }[]
}

// Scales a base ingredient quantity (stored against the recipe's base
// servings) to a target servings count, rounded to 2dp for display/add.
export function scaleQuantity(baseQuantity: number, baseServings: number, targetServings: number): number {
  if (!baseServings) return baseQuantity
  const scaled = (baseQuantity * targetServings) / baseServings
  return Math.round(scaled * 100) / 100
}

export interface ImportRecipeInput {
  /** Either a link to a recipe page or the text of a recipe. */
  input: string
}

/** A parsed recipe to pre-fill the form with. Nothing is saved until the user submits it. */
export interface RecipeDraft {
  recipe: CreateRecipeInput
  /** Photo found on an imported page, to be fetched through the import photo endpoint. */
  photo_url: string | null
}

// Imports can take a minute on a local model — longer than the proxies in
// front of the app keep a request open — so they run as jobs that are polled.
export type RecipeImportStatus = { ai_calls: AiCall[] } & (
  | { status: 'pending' }
  | { status: 'done'; draft: RecipeDraft }
  | { status: 'failed'; error: string }
)

/** One exchange with an AI model during an import, shown in the browser's console. */
export interface AiCall {
  provider: string
  name: string
  prompt: string
  seconds: number
  reply?: unknown
  /** Why it failed, if it did. */
  error?: string
}

/** A recipe as first read from a page or text, with its ingredients still as they were written. */
export type RecipeText = Omit<Required<CreateRecipeInput>, 'ingredients'> & { ingredients: string[] }

/** A recipe export file. Each recipe has the same shape as one being created, so exports import as they are. */
export interface RecipeFile {
  recipes: CreateRecipeInput[]
}

export interface ImportRecipeFileResult {
  imported: number
  /** Recipes left out because one with the same name already exists. */
  skipped: number
}
