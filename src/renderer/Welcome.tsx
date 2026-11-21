import { Welcome } from './kit/forms/Welcome'
import type { WelcomeChoice } from './kit/forms/Welcome'
import { openPopup } from './popup'

export type { WelcomeChoice } from './kit/forms/Welcome'

/** Asks a new user where their calendars are. Resolves to null when they put it off. */
export const openWelcome = async (): Promise<WelcomeChoice | null> =>
  openPopup<WelcomeChoice>((close) => <Welcome close={close} />)
