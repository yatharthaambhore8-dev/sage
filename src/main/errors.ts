/** An error whose text is written for the user and safe to show. */
export class FriendlyError extends Error {
  constructor(
    readonly title: string,
    readonly body: string
  ) {
    super(`${title}. ${body}`)
  }
}

export const isAbort = (error: unknown, signal?: AbortSignal): boolean =>
  signal?.aborted === true || (error instanceof Error && error.name === 'AbortError')

export function abortError(): Error {
  const error = new Error('Stopped')
  error.name = 'AbortError'
  return error
}
