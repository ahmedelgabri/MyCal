/** JSON turns an absent array item into null, but null clears a working location or Google client. */
export function packArgs(args: unknown[]): { args: unknown[]; missing: number[] } {
  return { args, missing: args.flatMap((arg, index) => (arg === undefined ? [index] : [])) }
}
