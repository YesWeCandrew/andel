import { useState } from 'react'
import type { ClipboardEvent } from 'react'
import { Plus } from 'iconoir-react'
import styles from './QuickAddIngredient.module.css'

interface QuickAddIngredientProps {
  value: string
  onChange: (value: string) => void
  /** Called with one or more lines of text, each an ingredient. */
  onAdd: (text: string) => void
}

/** Adds an ingredient from however it's naturally written, such as "1 tsp flour". */
export function QuickAddIngredient({ value, onChange, onAdd }: QuickAddIngredientProps) {
  const [focused, setFocused] = useState(false)

  function add() {
    if (value.trim()) onAdd(value)
  }

  // A single-line input would run a pasted list together, so take it directly.
  function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData.getData('text')
    if (value.trim() || !/\n\s*\S/.test(text.trim())) return
    event.preventDefault()
    onAdd(text)
  }

  return (
    <div className={`${styles.quickAdd} ${focused ? styles.focused : ''}`}>
      <input
        className={styles.input}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onPaste={handlePaste}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          // Enter adds the ingredient instead of saving the whole recipe.
          event.preventDefault()
          add()
        }}
        placeholder="Add, e.g. 1 tsp flour"
        aria-label="Add an ingredient"
        autoComplete="off"
        enterKeyHint="done"
      />
      <button
        type="button"
        className={styles.addButton}
        // Keeps focus (and a phone's keyboard) on the input for the next one.
        onMouseDown={(event) => event.preventDefault()}
        onClick={add}
        disabled={!value.trim()}
        aria-label="Add ingredient"
      >
        <Plus width={18} height={18} strokeWidth={2.2} />
      </button>
    </div>
  )
}
