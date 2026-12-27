import { useCallback, useMemo, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { Calendar, Cart, Check, Download, EditPencil, Minus, Plus } from 'iconoir-react'
import { useRecipe } from '../../hooks/useRecipe'
import { useUnits } from '../../hooks/useUnits'
import { usePageTitle } from '../../hooks/usePageTitle'
import { useGoBack } from '../../hooks/useGoBack'
import { recipeApi, scaleQuantity } from '../../api/recipe'
import type { CreateRecipeInput } from '../../api/recipe'
import { mealPlanApi } from '../../api/mealplan'
import { useAsyncList } from '../../hooks/useAsyncList'
import { formatDayLabel, formatShortDate, toISODate } from '../../lib/date'
import { formatQuantity } from '../../lib/format'
import { getErrorMessage } from '../../lib/errors'
import { RecipeForm } from './RecipeForm'
import { FormOverlay } from '../shared/FormOverlay'
import { BackButton } from '../shared/BackButton'
import { DayPicker } from '../shared/DayPicker'
import { Toast } from '../shared/Toast'
import { WidgetHeader } from '../shared/WidgetHeader'
import styles from './RecipeDetail.module.css'

/** How long an ingredient's button shows a tick after it's added to the shopping list. */
const ADDED_MS = 2000

function toggled(set: Set<number>, id: number): Set<number> {
  const next = new Set(set)
  if (!next.delete(id)) next.add(id)
  return next
}

export function RecipeDetail() {
  const { id } = useParams<{ id: string }>()
  const recipeId = Number(id)
  const navigate = useNavigate()
  const goBack = useGoBack()
  const location = useLocation()
  const units = useUnits()

  const { recipe, loading, error, refresh } = useRecipe(recipeId)
  usePageTitle(recipe ? recipe.name : 'Recipes')

  // Tagged with the recipe it was set on, so navigating to a different recipe
  // starts back at its own base servings rather than carrying the adjustment over.
  const [servingsOverride, setServingsOverride] = useState<{ recipeId: number; servings: number } | null>(null)
  const [addingIds, setAddingIds] = useState<Set<number>>(new Set())
  const [addingAll, setAddingAll] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const [addedIds, setAddedIds] = useState<Set<number>>(new Set())
  const [toast, setToast] = useState<string | null>(null)
  const clearToast = useCallback(() => setToast(null), [])

  // Ingredients ticked off while getting everything out to cook. Deliberately
  // not saved anywhere, so it's a clean list the next time the page is opened.
  const [crossedOffIds, setCrossedOffIds] = useState<Set<number>>(new Set())

  const todayIso = useMemo(() => toISODate(new Date()), [])
  const fetchPlanDates = useCallback(() => mealPlanApi.datesForRecipe(recipeId, todayIso), [recipeId, todayIso])
  const { data: planDates, refresh: refreshPlanDates } = useAsyncList(fetchPlanDates, 'Failed to load meal plan')
  const [planning, setPlanning] = useState(false)
  const [planSubmitting, setPlanSubmitting] = useState(false)
  const [planError, setPlanError] = useState<string | null>(null)

  const [formSubmitting, setFormSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  // /recipes/:id/edit opens the edit form as an overlay on top of this detail view.
  const editFormOpen = location.pathname.endsWith('/edit')

  function closeForm() {
    setFormError(null)
    // Pop the /edit entry rather than pushing the detail view again, so the
    // back button doesn't land on this same recipe a second time.
    goBack(`/recipes/${recipeId}`)
  }

  async function handleFormSubmit(input: CreateRecipeInput, photoFile: File | null) {
    setFormSubmitting(true)
    setFormError(null)
    try {
      await recipeApi.update(recipeId, input)
      if (photoFile) await recipeApi.uploadPhoto(recipeId, photoFile)
      await refresh()
      closeForm()
    } catch (err) {
      setFormError(getErrorMessage(err, 'Something went wrong, please try again'))
    } finally {
      setFormSubmitting(false)
    }
  }

  async function handleFormDelete() {
    setFormSubmitting(true)
    setFormError(null)
    try {
      await recipeApi.remove(recipeId)
      // Step back past both the /edit entry and the now-deleted recipe's page.
      goBack('/recipes', 2)
    } catch (err) {
      setFormError(getErrorMessage(err, 'Something went wrong, please try again'))
      setFormSubmitting(false)
    }
  }

  function closePlanner() {
    setPlanning(false)
    setPlanError(null)
  }

  async function handlePlan(date: string) {
    setPlanSubmitting(true)
    setPlanError(null)
    try {
      await mealPlanApi.create({ date, recipe_id: recipeId })
      closePlanner()
      const day = formatDayLabel(date, todayIso)
      setToast(`Planned for ${day === 'Today' || day === 'Tomorrow' ? day.toLowerCase() : day}`)
      await refreshPlanDates()
    } catch (err) {
      setPlanError(getErrorMessage(err, 'Something went wrong, please try again'))
    } finally {
      setPlanSubmitting(false)
    }
  }

  // Only on first load: refreshing after an edit shouldn't blank the page.
  if (loading && !recipe) {
    return (
      <div className={styles.detail}>
        <div className={styles.header}>
          <BackButton fallback="/recipes" />
        </div>
        <p className={styles.empty}>Loading…</p>
      </div>
    )
  }

  if (error || !recipe) {
    return (
      <div className={styles.detail}>
        <div className={styles.header}>
          <BackButton fallback="/recipes" />
        </div>
        <p className={styles.empty}>{error ?? 'Recipe not found.'}</p>
      </div>
    )
  }

  const recipeIdLoaded = recipe.id
  const servings = servingsOverride?.recipeId === recipeIdLoaded ? servingsOverride.servings : recipe.servings

  function changeServings(delta: number) {
    setServingsOverride({ recipeId: recipeIdLoaded, servings: Math.max(1, servings + delta) })
  }

  async function handleAddOne(ingredientId: number, quantity: number) {
    setActionError(null)
    setAddingIds((prev) => new Set(prev).add(ingredientId))
    try {
      await recipeApi.addIngredientToList(recipeId, ingredientId, quantity)
      setAddedIds((prev) => new Set(prev).add(ingredientId))
      setTimeout(() => {
        setAddedIds((prev) => {
          const next = new Set(prev)
          next.delete(ingredientId)
          return next
        })
      }, ADDED_MS)
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to add to shopping list'))
    } finally {
      setAddingIds((prev) => {
        const next = new Set(prev)
        next.delete(ingredientId)
        return next
      })
    }
  }

  async function handleAddAll() {
    if (!recipe) return
    setActionError(null)
    setAddingAll(true)
    try {
      const payload = recipe.ingredients.map((ingredient) => ({
        ingredientId: ingredient.id,
        quantity: scaleQuantity(ingredient.quantity, recipe.servings, servings),
      }))
      await recipeApi.addAllToList(recipeId, payload)
      const count = payload.length
      setToast(`Added ${count} ingredient${count === 1 ? '' : 's'} to the shopping list`)
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to add to shopping list'))
    } finally {
      setAddingAll(false)
    }
  }

  return (
    <div className={styles.detail}>
      <WidgetHeader
        title={recipe.name}
        isTile={false}
        backFallback="/recipes"
        flush
        primaryAction={
          <button
            type="button"
            className="button button-primary"
            onClick={handleAddAll}
            disabled={addingAll || recipe.ingredients.length === 0}
          >
            <Cart width={14} height={14} strokeWidth={2.2} />
            {addingAll ? 'Adding…' : 'Add all to shopping list'}
          </button>
        }
      >
        <button
          type="button"
          className="button button-secondary"
          onClick={() => navigate(`/recipes/${recipe.id}/edit`)}
        >
          <EditPencil width={14} height={14} strokeWidth={2.2} />
          Edit
        </button>
        <button type="button" className="button button-secondary" onClick={() => setPlanning(true)}>
          <Calendar width={14} height={14} strokeWidth={2.2} />
          Plan this
        </button>
        <a
          className="button button-secondary"
          href={recipeApi.exportOneUrl(recipe.id)}
          download
          title="Save this recipe as a JSON file"
        >
          <Download width={14} height={14} strokeWidth={2.2} />
          Export
        </a>
      </WidgetHeader>

      {recipe.photo_path && <img src={recipe.photo_path} alt="" className={styles.photo} />}

      {actionError && <p className={styles.error}>{actionError}</p>}

      {planDates && (planDates.last_cooked || planDates.next_planned) && (
        <p className={styles.planDates}>
          {planDates.last_cooked && (
            <span className="tag">Last cooked {formatShortDate(planDates.last_cooked, todayIso)}</span>
          )}
          {planDates.next_planned && (
            <span className="tag tag-outline">Planned for {formatShortDate(planDates.next_planned, todayIso)}</span>
          )}
        </p>
      )}

      {recipe.description && <p className={styles.description}>{recipe.description}</p>}

      <div className={styles.body}>
        <section className={styles.ingredientsSection}>
          <div className={styles.sectionHeader}>
            <h2>Ingredients</h2>
            <div className={styles.servingsStepper}>
              <button
                type="button"
                className={styles.stepperButton}
                onClick={() => changeServings(-1)}
                disabled={servings <= 1}
                aria-label="Fewer servings"
              >
                <Minus width={14} height={14} strokeWidth={2.2} />
              </button>
              <span className={styles.servingsCount}>
                {servings} serving{servings === 1 ? '' : 's'}
              </span>
              <button
                type="button"
                className={styles.stepperButton}
                onClick={() => changeServings(1)}
                aria-label="More servings"
              >
                <Plus width={14} height={14} strokeWidth={2.2} />
              </button>
            </div>
          </div>

          {recipe.ingredients.length === 0 ? (
            <p className={styles.empty}>No ingredients listed.</p>
          ) : (
            <ul className={styles.ingredientList}>
              {recipe.ingredients.map((ingredient) => {
                const quantity = scaleQuantity(ingredient.quantity, recipe.servings, servings)
                const crossedOff = crossedOffIds.has(ingredient.id)
                const added = addedIds.has(ingredient.id)
                return (
                  <li key={ingredient.id} className={styles.ingredientRow}>
                    <button
                      type="button"
                      className={`${styles.ingredient} ${crossedOff ? styles.crossedOff : ''}`}
                      onClick={() => setCrossedOffIds((prev) => toggled(prev, ingredient.id))}
                      aria-pressed={crossedOff}
                    >
                      <span className={styles.ingredientQty}>{formatQuantity(quantity, ingredient.unit)}</span>
                      <span className={styles.ingredientText}>
                        <span className={styles.ingredientName}>{ingredient.product}</span>
                        {ingredient.note && <span className={styles.ingredientNote}>{ingredient.note}</span>}
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`${styles.addButton} ${added ? styles.added : ''}`}
                      disabled={addingIds.has(ingredient.id)}
                      onClick={() => handleAddOne(ingredient.id, quantity)}
                      aria-label={
                        added ? `Added ${ingredient.product} to shopping list` : `Add ${ingredient.product} to shopping list`
                      }
                      title={added ? 'Added' : 'Add to shopping list'}
                    >
                      {added ? (
                        <Check width={18} height={18} strokeWidth={2.4} />
                      ) : (
                        <Cart width={16} height={16} strokeWidth={2} />
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section className={styles.stepsSection}>
          <h2>Steps</h2>
          {recipe.steps ? (
            <p className={styles.stepsText}>{recipe.steps}</p>
          ) : (
            <p className={styles.empty}>No steps yet.</p>
          )}
        </section>
      </div>

      {planning && (
        <DayPicker
          title={`Plan ${recipe.name}`}
          onPick={handlePlan}
          onClose={closePlanner}
          submitting={planSubmitting}
          error={planError}
        />
      )}

      <Toast message={toast} onDone={clearToast} />

      {editFormOpen && (
        <FormOverlay onClose={closeForm} maxWidth={720} align="top">
          <RecipeForm
            key={recipeId}
            initialRecipe={recipe}
            units={units}
            onSubmit={handleFormSubmit}
            onCancel={closeForm}
            onDelete={handleFormDelete}
            submitting={formSubmitting}
            error={formError}
          />
        </FormOverlay>
      )}
    </div>
  )
}
