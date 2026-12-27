import { api } from './client'
import type { CreateMealPlanEntryInput, MealPlanEntry, RecipePlanDates } from '../../../shared/meal_plan'

export type { CreateMealPlanEntryInput, MealPlanEntry } from '../../../shared/meal_plan'

export const mealPlanApi = {
  list: (start: string, end: string) => api.get<MealPlanEntry[]>(`/meal_plan?start=${start}&end=${end}`),
  datesForRecipe: (recipeId: number, today: string) =>
    api.get<RecipePlanDates>(`/meal_plan/recipe/${recipeId}?today=${today}`),
  create: (input: CreateMealPlanEntryInput) => api.post<MealPlanEntry>('/meal_plan', input),
  remove: (id: number) => api.delete<MealPlanEntry>(`/meal_plan/${id}`),
  reorder: (date: string, entryIds: number[]) =>
    api.post<MealPlanEntry[]>('/meal_plan/reorder', { date, entryIds }),
}
