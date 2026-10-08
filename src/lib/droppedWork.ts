import type { Project } from './types'

/** The collections where a missing id is somebody's work rather than a regenerated row.
 *  Blocks are left out: the sheet re-fills counts freely, so a block id going missing is
 *  ordinary editing, not loss. */
const KEPT = ['people', 'movements', 'clips', 'takes'] as const

export type Kept = (typeof KEPT)[number]

/** Which collections hold something in `remote` that `local` does not have at all. A
 *  later `updatedAt` only says a copy was touched last, not that it holds everything: a
 *  device that sat signed out for weeks and was edited once still reads as the newer copy,
 *  so pushing it on sign-in would erase whatever the cloud gained meanwhile. */
export function droppedWork(local: Project, remote: Project): Kept[] {
  return KEPT.filter((key) => {
    const have = new Set((local[key] ?? []).map((item) => item.id))
    return (remote[key] ?? []).some((item) => !have.has(item.id))
  })
}
