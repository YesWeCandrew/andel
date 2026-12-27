import { useCallback, useMemo, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Download, PizzaSlice, Search, Upload } from 'iconoir-react'
import { useRecipes } from '../../hooks/useRecipes'
import { useUnits } from '../../hooks/useUnits'
import { MAX_FITTED_ROWS, useTileFit } from '../../hooks/useTileFit'
import { usePageTitle } from '../../hooks/usePageTitle'
import { useGoBack } from '../../hooks/useGoBack'
import { recipeApi } from '../../api/recipe'
import type { CreateRecipeInput } from '../../api/recipe'
import { RecipeCard } from './RecipeCard'
import { RecipeForm } from './RecipeForm'
import { pickRandom } from './recipeHelpers'
import { filterRecipes } from '../../lib/search'
import { readJsonFile } from '../../lib/files'
import { getErrorMessage } from '../../lib/errors'
import { WidgetHeader } from '../shared/WidgetHeader'
import { ShowMore } from '../shared/ShowMore'
import { Toast } from '../shared/Toast'
import { NewButton } from '../shared/NewButton'
import { FormOverlay } from '../shared/FormOverlay'
import styles from './RecipeWidget.module.css'

interface RecipeWidgetProps {
  /**
   * 'full' renders the standalone app view; 'tile' renders a compact,
   * height-limited card meant to sit on the dashboard.
   */
  variant?: 'tile' | 'full'
  /** Called when a tile-variant widget wants to become the full view. */
  onExpand?: () => void
  /** How many random recipes to show in tile mode. Leave out to show as many as fit. */
  maxTileItems?: number
}

export function RecipeWidget({ variant = 'full', onExpand, maxTileItems }: RecipeWidgetProps) {
  const { recipes, loading, error, refresh } = useRecipes()
  const units = useUnits()
  const navigate = useNavigate()
  const goBack = useGoBack()
  const location = useLocation()
  const [search, setSearch] = useState('')

  const [formSubmitting, setFormSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const isTile = variant === 'tile'
  usePageTitle(isTile ? undefined : 'Recipes')

  // /recipes/new opens the create form as an overlay on top of the list.
  const newFormOpen = !isTile && location.pathname === '/recipes/new'

  function closeForm() {
    setFormError(null)
    // Pop the /recipes/new entry rather than pushing the list again.
    goBack('/recipes')
  }

  async function handleFormSubmit(input: CreateRecipeInput, photoFile: File | null) {
    setFormSubmitting(true)
    setFormError(null)
    try {
      const saved = await recipeApi.create(input)
      if (photoFile) await recipeApi.uploadPhoto(saved.id, photoFile)
      // Replace /recipes/new so going back from the new recipe skips the form.
      navigate(`/recipes/${saved.id}`, { replace: true })
    } catch (err) {
      setFormError(getErrorMessage(err, 'Something went wrong, please try again'))
    } finally {
      setFormSubmitting(false)
    }
  }

  // Re-picked whenever the recipe list itself changes (new fetch reference),
  // which is exactly when a fresh random selection makes sense.
  const randomRecipes = useMemo(() => pickRandom(recipes, maxTileItems ?? MAX_FITTED_ROWS), [recipes, maxTileItems])

  const query = search.trim()
  const filteredRecipes = useMemo(() => filterRecipes(recipes, query), [recipes, query])

  const visibleRecipes = isTile ? randomRecipes : filteredRecipes

  const listRef = useRef<HTMLDivElement>(null)
  const fitToTile = isTile && maxTileItems === undefined
  const fitting = useTileFit(listRef, recipes.length, fitToTile)
  const hiddenCount = recipes.length - (fitToTile ? fitting : visibleRecipes.length)

  const [toast, setToast] = useState<string | null>(null)
  const clearToast = useCallback(() => setToast(null), [])
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  async function handleImportFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // Lets the same file be picked again after fixing it.
    event.target.value = ''
    if (!file) return
    setImporting(true)
    setImportError(null)
    try {
      const { imported, skipped } = await recipeApi.importFile(await readJsonFile(file))
      const added = `Imported ${imported} recipe${imported === 1 ? '' : 's'}`
      setToast(skipped > 0 ? `${added}, skipped ${skipped} you already have` : added)
      await refresh()
    } catch (err) {
      setImportError(getErrorMessage(err, 'Something went wrong, please try again'))
    } finally {
      setImporting(false)
    }
  }

  function openRecipe(id: number) {
    navigate(`/recipes/${id}`)
  }

  return (
    <div className={`${styles.widget} ${isTile ? styles.tile : styles.full}`}>
      <WidgetHeader
        icon={PizzaSlice}
        title="Recipes"
        count={`${recipes.length} recipes`}
        isTile={isTile}
        onExpand={onExpand}
        primaryAction={<NewButton onClick={() => navigate('/recipes/new')} />}
      >
        <button
          type="button"
          className="button button-secondary"
          onClick={() => fileInputRef.current?.click()}
          disabled={importing}
          title="Add recipes from a JSON file"
        >
          <Upload width={14} height={14} strokeWidth={2.2} />
          {importing ? 'Importing…' : 'Import'}
        </button>
        <a className="button button-secondary" href={recipeApi.exportUrl} download title="Save all recipes as a JSON file">
          <Download width={14} height={14} strokeWidth={2.2} />
          Export
        </a>
      </WidgetHeader>
      {!isTile && (
        <input ref={fileInputRef} type="file" accept=".json,application/json" onChange={handleImportFile} hidden />
      )}

      {!isTile && (
        <div className={styles.searchRow}>
          <Search width={16} height={16} strokeWidth={2} className={styles.searchIcon} />
          <input
            className={styles.searchInput}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search recipes, ingredients…"
            aria-label="Search recipes"
          />
        </div>
      )}

      {error && <p className={styles.error}>{error}</p>}
      {importError && <p className={styles.error}>{importError}</p>}

      {loading && !recipes.length ? (
        <p className={styles.empty}>Loading…</p>
      ) : visibleRecipes.length === 0 ? (
        <p className={styles.empty}>
          {query ? 'No recipes match your search.' : 'No recipes yet — add your first one.'}
        </p>
      ) : (
        <div ref={listRef} className={isTile ? styles.tileList : styles.grid}>
          {visibleRecipes.map((recipe) => (
            <RecipeCard key={recipe.id} recipe={recipe} onClick={openRecipe} />
          ))}
        </div>
      )}

      {isTile && !loading && <ShowMore count={hiddenCount} noun={['recipe', 'recipes']} onClick={onExpand} />}
      {!isTile && <Toast message={toast} onDone={clearToast} />}

      {newFormOpen && (
        <FormOverlay onClose={closeForm} maxWidth={720} align="top">
          <RecipeForm
            units={units}
            onSubmit={handleFormSubmit}
            onCancel={closeForm}
            submitting={formSubmitting}
            error={formError}
          />
        </FormOverlay>
      )}
    </div>
  )
}
