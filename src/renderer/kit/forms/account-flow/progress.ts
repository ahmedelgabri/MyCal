import type { FeedPreview } from '../../../../shared/types'
import type { PickGroup } from './parts'
import type { Source } from './steps'

export type Step =
  | { at: 'start' }
  | { at: 'pick'; groups: PickGroup[]; sub: string; shown: ReadonlySet<string> }
  | { at: 'google-project' }
  | { at: 'google-values'; id: string; secret: string; error?: string }
  | { at: 'google-waiting' }
  | { at: 'icloud' }
  | { at: 'google-refused'; answer: string }
  | { at: 'link'; link: string; reading: boolean; found?: FeedPreview; name?: string; color?: string; wrong?: string }
  | { at: 'look' }
  | { at: 'settings' }
  | { at: 'tips'; calendars: number; events: number }

type Place = Step['at'][]

/**
 * The steps of a path, for the line that says where the user is. A step that is not needed is not on it:
 * skip Google setup if the project is ready. Only the first run ends with settings and tips.
 */
function pathOf(source: Source, hasClient: boolean, firstRun: boolean): Place[] {
  const own: Record<Source, Place[]> = {
    google: [
      ...(hasClient ? [] : [['google-project'] as Place, ['google-values'] as Place]),
      ['google-waiting', 'google-refused'],
      ['pick'],
    ],
    icloud: [['icloud'], ['pick']],
    link: [['link']],
  }
  return [['start'], ...own[source], ...(firstRun ? [['look'] as Place, ['settings'] as Place, ['tips'] as Place] : [])]
}

export function progress(
  at: Step['at'],
  source: Source,
  hasClient: boolean,
  firstRun: boolean,
): { at: number; of: number } {
  const path = pathOf(source, hasClient, firstRun)
  return { at: path.findIndex((places) => places.includes(at)) + 1, of: path.length }
}
