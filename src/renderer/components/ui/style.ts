import { createStore } from '@tanstack/react-store'

import type { UiStyle } from '../../settings'

/** The shadcn style the components are drawn in; Settings changes it. */
export const uiStyle = createStore<UiStyle>('mira')
