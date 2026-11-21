import { GoogleForm } from './kit/forms/GoogleForm'
import { openPopup } from './popup'

/** Asks for the Google client ID and secret. Resolves true when they were saved or removed. */
export async function openGoogleSetup(): Promise<boolean> {
  const status = await window.calendar.googleClient()
  return (
    (await openPopup<true>((close) => (
      <GoogleForm status={status} save={async (client) => window.calendar.saveGoogleClient(client)} close={close} />
    ))) === true
  )
}
