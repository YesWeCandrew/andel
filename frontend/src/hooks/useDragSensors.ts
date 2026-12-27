import { KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors } from '@dnd-kit/core'
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable'

/**
 * Drag sensors shared by every sortable list. Mouse and touch are handled
 * separately rather than with dnd-kit's PointerSensor, both because pointer
 * events only arrived in iOS 13 and because they need different gestures: a
 * mouse drags as soon as it moves, while a finger has to be able to scroll.
 *
 * `touchDelay` is how long a press must be held before it picks the item up.
 * Use 0 for a dedicated drag handle, which nobody scrolls from.
 */
export function useDragSensors(touchDelay: number) {
  return useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, {
      activationConstraint: touchDelay > 0 ? { delay: touchDelay, tolerance: 8 } : { distance: 4 },
    }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
}
