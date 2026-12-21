import type { Ref } from 'vue'

export type ReorderStep = 'lifted' | 'moved' | 'dropped' | 'cancelled'

/**
 * Reorders a list of ids in place: drag a row by its handle, or focus the handle, press Space or Enter, move with
 * the arrow keys and drop with Space or Enter; Escape cancels. `drop` gets the order from before the move.
 */
export function useReorder(order: Ref<string[]>, options: {
  focusGrip: (id: string) => void
  drop: (from: string[]) => unknown
  announce?: (step: ReorderStep, id: string) => void
}) {
  const lifted = ref<{ id: string, from: string[] }>()
  const dragging = ref<string>()
  // Moving the row in the DOM blurs its handle; that blur is not the user leaving.
  let moving = false
  let dragFrom: string[] = []

  function moveTo(id: string, index: number) {
    const next = order.value.filter(other => other !== id)
    next.splice(Math.min(Math.max(index, 0), next.length), 0, id)
    order.value = next
  }

  async function handleKey(event: KeyboardEvent, id: string) {
    const current = lifted.value
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault()
      if (!current) {
        lifted.value = { id, from: [...order.value] }
        options.announce?.('lifted', id)
        return
      }
      lifted.value = undefined
      options.announce?.('dropped', id)
      await options.drop(current.from)
    } else if (current && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault()
      moving = true
      moveTo(id, order.value.indexOf(id) + (event.key === 'ArrowUp' ? -1 : 1))
      options.announce?.('moved', id)
      await nextTick()
      options.focusGrip(id)
      moving = false
    } else if (current && event.key === 'Escape') {
      // A prevented Escape cancels the lift without closing the dialog around it.
      event.preventDefault()
      order.value = current.from
      lifted.value = undefined
      options.announce?.('cancelled', id)
    }
  }

  function cancelLift() {
    if (!lifted.value || moving) return
    order.value = lifted.value.from
    lifted.value = undefined
  }

  function dragStart(event: DragEvent, id: string) {
    dragging.value = id
    dragFrom = [...order.value]
    event.dataTransfer?.setData('text/plain', id)
  }

  function dragOver(event: DragEvent, id: string) {
    if (!dragging.value) return
    event.preventDefault()
    if (dragging.value !== id) moveTo(dragging.value, order.value.indexOf(id))
  }

  async function dragEnd() {
    if (!dragging.value) return
    dragging.value = undefined
    await options.drop(dragFrom)
  }

  return { lifted, dragging, moveTo, handleKey, cancelLift, dragStart, dragOver, dragEnd }
}
