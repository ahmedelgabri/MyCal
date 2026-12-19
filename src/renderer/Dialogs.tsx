import { Effect } from 'effect'

type Impl = typeof import('./dialogs-impl')

// Keep forms and pickers out of the first paint. An early click can use the same import before idle.
const load = Effect.tryPromise(async () => import('./dialogs-impl')).pipe(Effect.orDie)
export const preloadDialogs = Effect.asVoid(load)

const defer =
  <K extends keyof Impl>(name: K) =>
  (...args: Parameters<Impl[K]>): ReturnType<Impl[K]> =>
    Effect.flatMap(load, (impl) =>
      (
        impl[name] as (
          ...given: Parameters<Impl[K]>
        ) => Effect.Effect<Effect.Success<ReturnType<Impl[K]>>, Effect.Error<ReturnType<Impl[K]>>>
      )(...args),
    ) as ReturnType<Impl[K]>

export const askScope = defer('askScope')
export const askDeleteScope = defer('askDeleteScope')
export const askEmailGuests = defer('askEmailGuests')
export const confirmAction = defer('confirmAction')
export const askAboutBlocks = defer('askAboutBlocks')
export const promptText = defer('promptText')
export const openBlockDialog = defer('openBlockDialog')
export const openEditor = defer('openEditor')
export const openColorPicker = defer('openColorPicker')
export const openImportDialog = defer('openImportDialog')
export const openZonePicker = defer('openZonePicker')
export const openICloudSetup = defer('openICloudSetup')
export const openMacRemovalNotice = defer('openMacRemovalNotice')
export const openGoogleSetup = defer('openGoogleSetup')
