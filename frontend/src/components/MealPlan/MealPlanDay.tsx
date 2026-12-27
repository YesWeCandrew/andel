import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { Plus } from 'iconoir-react'
import type { MealPlanEntry } from '../../api/mealplan'
import { formatDayLabel } from './mealPlanHelpers'
import { MealPlanEntryCard } from './MealPlanEntryCard'
import styles from './MealPlanDay.module.css'

export const DAY_CONTAINER_PREFIX = 'day:'

interface MealPlanDayProps {
  date: string
  todayIso: string
  entries: MealPlanEntry[]
  onOpenRecipe: (recipeId: number) => void
  onRemove: (id: number) => void
  onMove: (entry: MealPlanEntry) => void
  onAdd: (date: string) => void
  /** Puts the add button beside the day's name, to save height on the dashboard. */
  compact?: boolean
  /** Not on show, so cards can't be dropped here. */
  hidden?: boolean
}

export function MealPlanDay({
  date,
  todayIso,
  entries,
  onOpenRecipe,
  onRemove,
  onMove,
  onAdd,
  compact = false,
  hidden = false,
}: MealPlanDayProps) {
  const { setNodeRef } = useDroppable({ id: `${DAY_CONTAINER_PREFIX}${date}`, disabled: hidden })

  const addButton = (
    <button
      type="button"
      className={styles.addButton}
      onClick={() => onAdd(date)}
      aria-label={`Add to ${formatDayLabel(date, todayIso)}`}
    >
      <Plus width={14} height={14} strokeWidth={2.2} />
      Add
    </button>
  )

  return (
    <div ref={setNodeRef} className={`${styles.day} ${compact ? styles.compact : ''}`}>
      <div className={styles.labelRow} data-fit-row="heading">
        <h3 className={date === todayIso ? 'tag tag-outline' : 'tag'}>{formatDayLabel(date, todayIso)}</h3>
        {compact && addButton}
      </div>
      <div className={styles.list}>
        <SortableContext
          items={entries.map((e) => e.id)}
          strategy={verticalListSortingStrategy}
          disabled={hidden}
        >
          {entries.map((entry) => (
            <MealPlanEntryCard key={entry.id} entry={entry} onOpen={onOpenRecipe} onRemove={onRemove} onMove={onMove} />
          ))}
        </SortableContext>
      </div>
      {!compact && addButton}
    </div>
  )
}
