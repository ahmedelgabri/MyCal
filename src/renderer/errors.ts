/**
 * Electron wraps errors from the main process; people only need the original message. The wrapper names
 * the error's class, such as `Error` or a typed error like `ApiError`.
 */
export function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']+': (?:\w+: )?/u, '')
}
