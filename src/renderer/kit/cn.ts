/** Joins truthy class names without bundling `tailwind-merge` into the desktop app. */
export const cn = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ')
