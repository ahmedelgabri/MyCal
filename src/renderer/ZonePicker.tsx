import { ZonePicker } from './kit/Pickers'
import { openPopup } from './popup'

/**
 * A search box with zones listed as "Los Angeles · America" with their offset and current time.
 * Resolves with the picked zone ID, or null when dismissed.
 */
export async function openZonePicker(anchor: DOMRect, use24Hour: boolean): Promise<string | null> {
  return openPopup<string>((close) => <ZonePicker anchor={anchor} use24Hour={use24Hour} close={close} />)
}
