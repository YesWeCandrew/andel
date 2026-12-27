import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { TodoWidget } from '../Todo/TodoWidget'
import { ShoppingListWidget } from '../ShoppingList/ShoppingListWidget'
import { RecipeWidget } from '../Recipe/RecipeWidget'
import { MealPlanWidget } from '../MealPlan/MealPlanWidget'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { usePageTitle } from '../../hooks/usePageTitle'
import { formatDisplayDate, formatDisplayTime, getGreeting } from '../../lib/date'
import { WeatherNow } from './WeatherNow'
import styles from './Dashboard.module.css'

// Side by side, tiles share the window's height and show whatever fits. Stacked
// on a phone the page scrolls instead, so each is kept to a few rows.
const STACKED_TILE_ITEMS = 3

export function Dashboard() {
  const navigate = useNavigate()
  const [now, setNow] = useState(() => new Date())

  usePageTitle('Home')

  const stacked = useMediaQuery('(max-width: 640px)')
  const maxTileItems = stacked ? STACKED_TILE_ITEMS : undefined

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(id)
  }, [])

  return (
    <div className={styles.dashboard}>
      <header className={styles.header}>
        <img src="/favicon.svg" alt="Andel" className={styles.logo} />
        <div className={styles.headerText}>
          <p className={styles.greeting}>{getGreeting(now)}</p>
          <p className={styles.date}>{formatDisplayDate(now)}</p>
        </div>
        <div className={styles.status}>
          {/* There's no room for it beside the greeting on a phone. */}
          {!stacked && <WeatherNow />}
          <p className={styles.time}>{formatDisplayTime(now)}</p>
        </div>
      </header>

      <div className={styles.tiles}>
        <TodoWidget variant="tile" maxTileItems={maxTileItems} onExpand={() => navigate('/todo')} />
        <ShoppingListWidget variant="tile" maxTileItems={maxTileItems} onExpand={() => navigate('/shoppinglist')} />
        <MealPlanWidget variant="tile" maxTileItems={maxTileItems} onExpand={() => navigate('/mealplan')} />
        <RecipeWidget variant="tile" maxTileItems={maxTileItems} onExpand={() => navigate('/recipes')} />
      </div>
    </div>
  )
}
