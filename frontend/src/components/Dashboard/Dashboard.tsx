import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { TodoWidget } from '../Todo/TodoWidget'
import { ShoppingListWidget } from '../ShoppingList/ShoppingListWidget'
import { RecipeWidget } from '../Recipe/RecipeWidget'
import { MealPlanWidget } from '../MealPlan/MealPlanWidget'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { usePageTitle } from '../../hooks/usePageTitle'
import { formatDisplayDate, formatDisplayTime, getGreeting } from '../../lib/date'
import styles from './Dashboard.module.css'

// Side by side, the tiles share a height and scroll, so there's room for more
// in each. Stacked on a phone they're as tall as their content, so it's kept short.
const TILE_ITEMS = 10
const STACKED_TILE_ITEMS = 3

export function Dashboard() {
  const navigate = useNavigate()
  const [now, setNow] = useState(() => new Date())

  usePageTitle('Home')

  const stacked = useMediaQuery('(max-width: 640px)')
  const maxTileItems = stacked ? STACKED_TILE_ITEMS : TILE_ITEMS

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
        <p className={styles.time}>{formatDisplayTime(now)}</p>
      </header>

      <div className={styles.tiles}>
        <TodoWidget variant="tile" maxTileItems={maxTileItems} onExpand={() => navigate('/todo')} />
        <ShoppingListWidget variant="tile" maxTileItems={maxTileItems} onExpand={() => navigate('/shoppinglist')} />
        <MealPlanWidget variant="tile" onExpand={() => navigate('/mealplan')} />
        <RecipeWidget variant="tile" maxTileItems={stacked ? 3 : 4} onExpand={() => navigate('/recipes')} />
      </div>
    </div>
  )
}
