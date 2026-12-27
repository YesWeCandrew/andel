import styles from './widget.module.css'

interface ShowMoreProps {
  count: number
  /** What's being counted, singular and plural. */
  noun: [string, string]
  onClick?: () => void
}

/** Footer of a dashboard tile that has more than it can show. */
export function ShowMore({ count, noun, onClick }: ShowMoreProps) {
  if (count <= 0) return null
  return (
    <button type="button" className={styles.seeAll} onClick={onClick}>
      Show {count} more {noun[count === 1 ? 0 : 1]}
    </button>
  )
}
