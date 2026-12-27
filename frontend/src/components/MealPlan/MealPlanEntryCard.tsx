import { useCallback } from 'react'
import type { SyntheticEvent } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { CalendarArrowUp, PizzaSlice, Xmark } from 'iconoir-react'
import type { MealPlanEntry } from '../../api/mealplan'
import styles from './MealPlanEntryCard.module.css'

interface MealPlanEntryCardProps {
  entry: MealPlanEntry
  onOpen: (recipeId: number) => void
  onRemove: (id: number) => void
  /** Opens the day picker — the alternative to dragging. */
  onMove: (entry: MealPlanEntry) => void
}

// Pressing a card's own buttons shouldn't start a drag.
function stopDrag(event: SyntheticEvent) {
  event.stopPropagation()
}

export function MealPlanEntryCard({ entry, onOpen, onRemove, onMove }: MealPlanEntryCardProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: entry.id })

  // Making the card itself the activator keeps Enter on the buttons inside it
  // opening the recipe, rather than starting a keyboard drag.
  const cardRef = useCallback(
    (node: HTMLElement | null) => {
      setNodeRef(node)
      setActivatorNodeRef(node)
    },
    [setNodeRef, setActivatorNodeRef],
  )

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  }

  return (
    <div ref={cardRef} data-fit-row="" style={style} className={styles.card} {...attributes} {...listeners}>
      <button
        type="button"
        className={styles.body}
        disabled={!entry.recipe}
        onClick={() => entry.recipe && onOpen(entry.recipe.id)}
      >
        <span className={styles.photo}>
          {entry.recipe?.photo_path ? (
            <img src={entry.recipe.photo_path} alt="" className={styles.photoImg} />
          ) : entry.recipe ? (
            <PizzaSlice width={22} height={22} strokeWidth={1.6} className={styles.photoPlaceholder} />
          ) : null}
        </span>
        <span className={styles.text}>
          <span className={styles.name}>{entry.recipe?.name ?? entry.note}</span>
          {entry.recipe?.description && <span className={styles.description}>{entry.recipe.description}</span>}
        </span>
      </button>
      <div className={styles.actions} onMouseDown={stopDrag} onTouchStart={stopDrag}>
        <button
          type="button"
          className={styles.actionButton}
          onClick={() => onMove(entry)}
          aria-label="Move to another day"
          title="Move to another day"
        >
          <CalendarArrowUp width={18} height={18} strokeWidth={1.8} />
        </button>
        <button
          type="button"
          className={`${styles.actionButton} ${styles.removeButton}`}
          onClick={() => onRemove(entry.id)}
          aria-label="Remove"
          title="Remove"
        >
          <Xmark width={16} height={16} strokeWidth={2} />
        </button>
      </div>
    </div>
  )
}
