// src/lib/knownProducts.ts
import { eq } from 'drizzle-orm'
import { db } from '../db.ts'
import { product, recipe_ingredient, unit } from '../schema.ts'
import type { Household, KnownProduct } from './recipeImport/matchProducts.ts'

/** Turns every use of every product into how each is usually measured. */
export function summariseUses(rows: { product: string; recipe_id: number; unit: string | null; quantity: number }[]): KnownProduct[] {
  const byProduct = new Map<string, typeof rows>()
  for (const row of rows) byProduct.set(row.product, [...(byProduct.get(row.product) ?? []), row])

  const known: KnownProduct[] = []
  for (const [name, uses] of byProduct) {
    const recipes = new Set(uses.map(({ recipe_id }) => recipe_id)).size
    // Used once could be a one-off, or a synonym from an earlier import.
    if (recipes < 2) continue

    const amountsByUnit = new Map<string, number[]>()
    for (const { unit, quantity } of uses) {
      const key = unit || 'piece'
      amountsByUnit.set(key, [...(amountsByUnit.get(key) ?? []), quantity])
    }
    const [usualUnit, amounts] = [...amountsByUnit].sort((a, b) => b[1].length - a[1].length)[0]!
    amounts.sort((a, b) => a - b)
    // The middle amount, so one huge batch doesn't skew it.
    known.push({ product: name, uses: recipes, unit: usualUnit, quantity: amounts[Math.floor((amounts.length - 1) / 2)]! })
  }
  return known
}

/** Products used in at least two recipes, and every unit. */
export async function getHousehold(): Promise<Household> {
  const rows = await db.select({
    product: product.product,
    recipe_id: recipe_ingredient.recipe_id,
    unit: unit.unit,
    quantity: recipe_ingredient.quantity,
  })
    .from(recipe_ingredient)
    .innerJoin(product, eq(recipe_ingredient.product_id, product.id))
    .leftJoin(unit, eq(recipe_ingredient.unit_id, unit.id))
    .where(eq(product.active, true))
  const units = await db.select({ unit: unit.unit }).from(unit).where(eq(unit.active, true))
  return {
    products: summariseUses(rows.flatMap((row) => (row.product ? [{ ...row, product: row.product }] : []))),
    units: units.flatMap((row) => row.unit ?? []),
  }
}
