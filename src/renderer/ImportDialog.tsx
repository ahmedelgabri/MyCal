import { ImportForm } from './kit/forms/ImportForm'
import type { ImportChoice, ImportOptions } from './kit/forms/ImportForm'
import { openPopup } from './popup'

export type { ImportChoice } from './kit/forms/ImportForm'

/** Shows what is in a file and asks where it goes. Resolves with null when the user cancels. */
export async function openImportDialog(options: ImportOptions): Promise<ImportChoice | null> {
  return openPopup((close) => <ImportForm {...options} close={close} />)
}
