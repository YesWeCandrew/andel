import { useMemo, useState } from 'react'
import { Xmark } from 'iconoir-react'
import { addDaysISO, formatDayLabel, toISODate } from '../../lib/date'
import { FormOverlay } from './FormOverlay'
import styles from './DayPicker.module.css'

const QUICK_DAYS = 8

interface DayPickerProps {
  title: string
  /** Shown but not selectable, e.g. the day a meal is already on. */
  currentDate?: string
  onPick: (date: string) => void
  onClose: () => void
  submitting?: boolean
  error?: string | null
}

/** Overlay for choosing a day: one tap for the coming week, or any date from the calendar. */
export function DayPicker({ title, currentDate, onPick, onClose, submitting = false, error = null }: DayPickerProps) {
  const todayIso = useMemo(() => toISODate(new Date()), [])
  const days = useMemo(() => Array.from({ length: QUICK_DAYS }, (_, i) => addDaysISO(todayIso, i)), [todayIso])
  const [otherDate, setOtherDate] = useState('')

  return (
    <FormOverlay onClose={onClose} maxWidth={400}>
      <div className={styles.picker}>
        <div className={styles.headerRow}>
          <h2 className={styles.heading}>{title}</h2>
          <button type="button" className={styles.closeButton} onClick={onClose} aria-label="Close">
            <Xmark width={16} height={16} strokeWidth={2} />
          </button>
        </div>

        {error && <p className={styles.error}>{error}</p>}

        <div className={styles.days}>
          {days.map((day) => (
            <button
              key={day}
              type="button"
              className={styles.day}
              disabled={submitting || day === currentDate}
              onClick={() => onPick(day)}
            >
              {formatDayLabel(day, todayIso)}
            </button>
          ))}
        </div>

        <div className={styles.other}>
          <input
            type="date"
            className={styles.dateInput}
            value={otherDate}
            onChange={(event) => setOtherDate(event.target.value)}
            aria-label="Another date"
          />
          <button
            type="button"
            className="button button-primary"
            disabled={submitting || !otherDate || otherDate === currentDate}
            onClick={() => onPick(otherDate)}
          >
            Choose
          </button>
        </div>
      </div>
    </FormOverlay>
  )
}
