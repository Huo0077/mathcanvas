export interface PointerCoordinate {
  x: number
  y: number
}

type Listener = () => void

let currentCoordinate: PointerCoordinate | null = null
const listeners = new Set<Listener>()

function notify(): void {
  for (const listener of listeners) listener()
}

export function getPointerCoordinateSnapshot(): PointerCoordinate | null {
  return currentCoordinate
}

export function subscribePointerCoordinate(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function setPointerCoordinate(next: PointerCoordinate | null): void {
  if (next === null) {
    if (currentCoordinate === null) return
    currentCoordinate = null
    notify()
    return
  }
  if (
    currentCoordinate !== null &&
    currentCoordinate.x.toFixed(2) === next.x.toFixed(2) &&
    currentCoordinate.y.toFixed(2) === next.y.toFixed(2)
  ) {
    return
  }
  currentCoordinate = next
  notify()
}
