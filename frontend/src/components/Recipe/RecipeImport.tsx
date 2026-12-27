import { useState } from 'react'
import type { CreateRecipeInput } from '../../api/recipe'
import { useRecipeImport } from '../../hooks/useRecipeImport'
import styles from './RecipeImport.module.css'

interface RecipeImportProps {
  /** Whether importing would replace something already typed into the form. */
  formHasContent: boolean
  onImported: (recipe: CreateRecipeInput, photo: File | null) => void
}

/** Paste box at the top of the new recipe form that fills the form in from a link or text. */
export function RecipeImport({ formHasContent, onImported }: RecipeImportProps) {
  const [input, setInput] = useState('')
  const [imported, setImported] = useState(false)
  const { importing, error, start } = useRecipeImport((recipe, photo) => {
    setInput('')
    setImported(true)
    onImported(recipe, photo)
  })

  function handleImport() {
    if (formHasContent && !window.confirm("Replace what's in the form with the imported recipe?")) return
    setImported(false)
    start(input)
  }

  return (
    <div className={styles.import}>
      <label className={styles.label} htmlFor="recipe-import">
        Import a recipe
      </label>
      <textarea
        id="recipe-import"
        className={styles.input}
        value={input}
        onChange={(event) => setInput(event.target.value)}
        rows={3}
        placeholder="Paste a link, or the text of a recipe"
        disabled={importing}
      />
      <div className={styles.footer}>
        <p className={error ? styles.error : styles.status} role="status">
          {importing
            ? 'Reading the recipe… this can take a minute.'
            : (error ?? (imported ? 'Filled in below. Check it over before saving.' : 'Fills in the form for you to check.'))}
        </p>
        <button
          type="button"
          className="button button-secondary"
          onClick={handleImport}
          disabled={importing || !input.trim()}
        >
          {importing ? 'Importing…' : 'Import'}
        </button>
      </div>
    </div>
  )
}
