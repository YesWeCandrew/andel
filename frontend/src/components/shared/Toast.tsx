import { useEffect } from 'react'
import { Check } from 'iconoir-react'
import styles from './Toast.module.css'

const VISIBLE_MS = 3000

interface ToastProps {
  message: string | null
  onDone: () => void
}

/** Brief confirmation at the bottom of the screen. Always mounted, so screen readers announce changes. */
export function Toast({ message, onDone }: ToastProps) {
  useEffect(() => {
    if (!message) return
    const timeout = setTimeout(onDone, VISIBLE_MS)
    return () => clearTimeout(timeout)
  }, [message, onDone])

  return (
    <div className={styles.region} role="status">
      {message && (
        <div className={styles.toast}>
          <Check width={18} height={18} strokeWidth={2.2} className={styles.icon} />
          <span className={styles.message}>{message}</span>
        </div>
      )}
    </div>
  )
}
