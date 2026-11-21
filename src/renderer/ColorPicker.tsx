import { ColorPicker } from './kit/Pickers'
import { openPopup } from './popup'

/** A small palette beside the anchor. Resolves with the picked color, or null when dismissed. */
export async function openColorPicker(anchor: DOMRect, current: string): Promise<string | null> {
  return openPopup<string>((close) => <ColorPicker anchor={anchor} current={current} close={close} />)
}
