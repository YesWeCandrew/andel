// src/lib/recipeFile.ts
import type { CreateRecipeInput, RecipeIngredientInput } from '../../../shared/recipe.ts'

/** A problem with an uploaded file, worded for the user. */
export class RecipeFileError extends Error {}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function optionalText(value: unknown, field: string, where: string): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new RecipeFileError(`${where}: "${field}" should be text.`)
  return value.trim()
}

function readIngredient(value: unknown, where: string): RecipeIngredientInput {
  if (!isObject(value)) throw new RecipeFileError(`${where} isn't in the right format.`)
  const product = optionalText(value.product, 'product', where)
  if (!product) throw new RecipeFileError(`${where} is missing its "product".`)
  const quantity = value.quantity ?? 1
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 0) {
    throw new RecipeFileError(`${where}: "quantity" should be a number.`)
  }
  const note = optionalText(value.note, 'note', where)
  return { product, quantity, unit: optionalText(value.unit, 'unit', where), ...(note && { note }) }
}

function readRecipe(value: unknown, position: number): CreateRecipeInput {
  const unnamed = `Recipe ${position}`
  if (!isObject(value)) throw new RecipeFileError(`${unnamed} isn't in the right format.`)
  const name = optionalText(value.name, 'name', unnamed)
  if (!name) throw new RecipeFileError(`${unnamed} is missing its "name".`)

  const where = `"${name}"`
  const servings = value.servings ?? 1
  if (typeof servings !== 'number' || !Number.isInteger(servings) || servings < 1) {
    throw new RecipeFileError(`${where}: "servings" should be a whole number.`)
  }
  const ingredients = value.ingredients ?? []
  if (!Array.isArray(ingredients)) throw new RecipeFileError(`${where}: "ingredients" should be a list.`)

  return {
    name,
    description: optionalText(value.description, 'description', where),
    servings,
    ingredients: ingredients.map((ingredient, index) => readIngredient(ingredient, `${where}, ingredient ${index + 1}`)),
    steps: optionalText(value.steps, 'steps', where),
  }
}

/** A download name for one recipe, in plain ASCII as it's sent in a header. */
export function recipeFileName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '')
  return `${slug || 'recipe'}.json`
}

/**
 * Checks a whole export file before any of it is saved. Also takes a bare list
 * or a single recipe, as those are easy to end up with when editing by hand.
 */
export function readRecipeFile(data: unknown): CreateRecipeInput[] {
  const recipes = isObject(data) && Array.isArray(data.recipes) ? data.recipes
    : Array.isArray(data) ? data
    : isObject(data) && 'name' in data ? [data]
    : null
  if (!recipes) throw new RecipeFileError("That file doesn't look like a recipe export.")
  if (recipes.length === 0) throw new RecipeFileError('That file has no recipes in it.')
  return recipes.map((recipe, index) => readRecipe(recipe, index + 1))
}
