// The link scheme and shell command must name the same installation.
declare global {
  interface ImportMeta {
    readonly calendarCommand?: string
  }
}
export const COMMAND = import.meta.calendarCommand ?? 'mycal'
