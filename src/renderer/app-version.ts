/** The MyCal that runs. It does not change while the window is open. */
export const versionQuery = {
  queryKey: ['app-version'],
  queryFn: async (): Promise<string> => window.calendar.appVersion(),
  staleTime: Infinity,
}
