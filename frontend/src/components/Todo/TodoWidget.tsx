import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { CheckCircle, CheckCircleSolid } from 'iconoir-react'
import { useTodos } from '../../hooks/useTodos'
import { TodoItem } from './TodoItem'
import { TodoForm } from './TodoForm'
import { MAX_FITTED_ROWS, useTileFit } from '../../hooks/useTileFit'
import { usePageTitle } from '../../hooks/usePageTitle'
import { useGoBack } from '../../hooks/useGoBack'
import { getLastCompletedMap, getTodoStatus } from './todoHelpers'
import { getErrorMessage } from '../../lib/errors'
import { WidgetHeader } from '../shared/WidgetHeader'
import { ShowMore } from '../shared/ShowMore'
import { NewButton } from '../shared/NewButton'
import { FormOverlay } from '../shared/FormOverlay'
import type { UpsertTodoInput } from '../../api/todos'
import styles from './TodoWidget.module.css'

interface TodoWidgetProps {
  /**
   * 'full' renders the standalone app view; 'tile' renders a compact,
   * height-limited card meant to sit on the dashboard. Both render the same
   * live data and support completing/editing todos directly.
   */
  variant?: 'tile' | 'full'
  /** Called when a tile-variant widget wants to become the full view. */
  onExpand?: () => void
  /** How many rows to show in tile mode. Leave out to show as many as fit. */
  maxTileItems?: number
}

export function TodoWidget({ variant = 'full', onExpand, maxTileItems }: TodoWidgetProps) {
  const { todos, logs, loading, error, create, update, complete, remove } = useTodos()
  const navigate = useNavigate()
  const goBack = useGoBack()
  const location = useLocation()
  const { id: idParam } = useParams<{ id?: string }>()

  const [formSubmitting, setFormSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [pendingIds, setPendingIds] = useState<Set<number>>(new Set())
  const [showCompleted, setShowCompleted] = useState(false)

  const isTile = variant === 'tile'
  usePageTitle(isTile ? undefined : 'To do')

  // Route-derived form state: /todo/new opens the create form, /todo/:id
  // opens that todo for editing (full variant only). On the dashboard tile,
  // "New" instead opens the same form in place via history state, so the
  // URL stays on "/" but the browser back button still closes it.
  const tileNewFormOpen = isTile && Boolean((location.state as { newTodo?: boolean } | null)?.newTodo)
  // Wait for todos to finish loading before opening an existing-item edit —
  // otherwise the form mounts against an empty list, resolves no match, and
  // renders as a blank "new" form that never recovers once the data arrives.
  const fullFormOpen = !isTile && idParam !== undefined && (idParam === 'new' || !loading)
  const formOpen = fullFormOpen || tileNewFormOpen
  const editingTodo = idParam && idParam !== 'new' ? (todos.find((t) => String(t.id) === idParam) ?? null) : null

  // If a linked/bookmarked id doesn't match a real todo once loading finishes, bounce back to the list.
  useEffect(() => {
    if (!isTile && idParam && idParam !== 'new' && !loading && !editingTodo) {
      navigate('/todo', { replace: true })
    }
  }, [isTile, idParam, loading, editingTodo, navigate])

  const lastCompletedMap = useMemo(() => getLastCompletedMap(logs), [logs])
  const activeTodos = useMemo(() => todos.filter((t) => t.active), [todos])
  const completedTodos = useMemo(() => todos.filter((t) => !t.active), [todos])
  const baseTodos = showCompleted ? completedTodos : activeTodos
  const visibleTodos = isTile ? baseTodos.slice(0, maxTileItems ?? MAX_FITTED_ROWS) : baseTodos

  const listRef = useRef<HTMLUListElement>(null)
  const fitToTile = isTile && maxTileItems === undefined
  const fitting = useTileFit(listRef, baseTodos.length, fitToTile)
  const hiddenCount = baseTodos.length - (fitToTile ? fitting : visibleTodos.length)

  const dueCount = useMemo(
    () =>
      activeTodos.filter((t) => {
        const status = getTodoStatus(t)
        return status === 'overdue' || status === 'due-today'
      }).length,
    [activeTodos],
  )

  function openCreateForm() {
    setFormError(null)
    if (isTile) {
      navigate(location.pathname, { state: { newTodo: true } })
    } else {
      navigate('/todo/new')
    }
  }

  function openEditForm(todo: { id: number }) {
    setFormError(null)
    navigate(`/todo/${todo.id}`)
  }

  function closeForm() {
    setFormError(null)
    // Pop the history entry the form was opened with, rather than pushing
    // another one, so the back button doesn't have to step over it.
    goBack(isTile ? location.pathname : '/todo')
  }

  async function handleComplete(id: number) {
    setPendingIds((prev) => new Set(prev).add(id))
    try {
      await complete(id)
    } catch (err) {
      console.error('Failed to complete todo', err)
    } finally {
      setPendingIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }

  async function handleDelete() {
    if (!editingTodo) return
    setFormSubmitting(true)
    setFormError(null)
    try {
      await remove([editingTodo.id])
      closeForm()
    } catch (err) {
      setFormError(getErrorMessage(err, 'Something went wrong, please try again'))
    } finally {
      setFormSubmitting(false)
    }
  }

  async function handleFormSubmit(input: UpsertTodoInput) {
    setFormSubmitting(true)
    setFormError(null)
    try {
      if (editingTodo) {
        await update(editingTodo.id, input)
      } else {
        await create(input)
      }
      closeForm()
    } catch (err) {
      setFormError(getErrorMessage(err, 'Something went wrong, please try again'))
    } finally {
      setFormSubmitting(false)
    }
  }

  return (
    <div className={`${styles.widget} ${isTile ? styles.tile : styles.full}`}>
      <WidgetHeader
        icon={CheckCircle}
        title="To do"
        count={`${dueCount} due`}
        isTile={isTile}
        onExpand={onExpand}
        primaryAction={<NewButton onClick={openCreateForm} />}
      >
        <button
          type="button"
          className="button button-secondary"
          onClick={(event) => {
            event.stopPropagation()
            setShowCompleted((prev) => !prev)
          }}
        >
          {showCompleted ? (
            <CheckCircle width={14} height={14} strokeWidth={2.2} />
          ) : (
            <CheckCircleSolid width={14} height={14} strokeWidth={2.2} />
          )}
          {showCompleted ? 'Show active' : 'Show completed'}
        </button>
      </WidgetHeader>

      {error && <p className={styles.error}>{error}</p>}

      {loading ? (
        <p className={styles.empty}>Loading…</p>
      ) : visibleTodos.length === 0 ? (
        <p className={styles.empty}>
          {showCompleted ? 'No completed to-dos yet.' : 'Nothing due — enjoy the free time.'}
        </p>
      ) : (
        <ul ref={listRef} className={styles.list}>
          {visibleTodos.map((todo) => (
            <TodoItem
              key={todo.id}
              todo={todo}
              status={getTodoStatus(todo)}
              lastCompletedOn={lastCompletedMap[todo.id] ?? null}
              completing={pendingIds.has(todo.id)}
              onComplete={handleComplete}
              onEdit={openEditForm}
            />
          ))}
        </ul>
      )}

      {isTile && !loading && <ShowMore count={hiddenCount} noun={['to-do', 'to-dos']} onClick={onExpand} />}

      {formOpen && (
        <FormOverlay onClose={closeForm}>
          <TodoForm
            key={idParam}
            initialTodo={editingTodo}
            onSubmit={handleFormSubmit}
            onCancel={closeForm}
            onDelete={editingTodo ? handleDelete : undefined}
            submitting={formSubmitting}
            error={formError}
          />
        </FormOverlay>
      )}
    </div>
  )
}
