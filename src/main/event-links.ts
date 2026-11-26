import { handOver } from './hand-over'

/** A mycal:// link opened in another app, such as Raycast. The window reads what it points to. */
export const openedLink = handOver<string>()
