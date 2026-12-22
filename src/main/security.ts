import { readFile } from 'node:fs/promises'
import { extname, isAbsolute, relative, resolve } from 'node:path'
import { app, protocol, session, type WebContents } from 'electron'

const DEV_URL = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']

/** The page Sage's interface is loaded from. Nothing else may talk to the main process. */
export const APP_URL = DEV_URL ?? 'app://sage/index.html'

const PROD_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob:",
  "media-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join('; ')

// Vite's hot reload needs inline scripts, inline styles and a websocket. Development only.
const DEV_CSP = PROD_CSP.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
  .replace("style-src 'self'", "style-src 'self' 'unsafe-inline'")
  .replace("connect-src 'self'", "connect-src 'self' ws://127.0.0.1:* ws://localhost:*")

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.woff2': 'font/woff2'
}

/** Must run before the app is ready. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }
  ])
}

export function isTrustedUrl(url: string): boolean {
  try {
    const a = new URL(url)
    const b = new URL(APP_URL)
    // `origin` is "null" for custom schemes in Node, so compare the parts.
    return a.protocol === b.protocol && a.host === b.host
  } catch {
    return false
  }
}

export function setupSession(): void {
  const rendererRoot = resolve(__dirname, '../renderer')

  protocol.handle('app', async (request) => {
    const url = new URL(request.url)
    const file = resolve(rendererRoot, '.' + decodeURIComponent(url.pathname))
    const rel = relative(rendererRoot, file)
    const type = MIME[extname(file).toLowerCase()]
    if (url.host !== 'sage' || !rel || rel.startsWith('..') || isAbsolute(rel) || !type) {
      return new Response('Not found', { status: 404 })
    }
    try {
      return new Response(new Uint8Array(await readFile(file)), {
        headers: {
          'Content-Type': type,
          'Content-Security-Policy': PROD_CSP,
          'X-Content-Type-Options': 'nosniff'
        }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })

  const ses = session.defaultSession

  if (DEV_URL) {
    ses.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [DEV_CSP] }
      })
    })
  }

  // Microphone and camera for our own page only. Screen pictures are taken by the main process.
  ses.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const types = 'mediaTypes' in details ? (details.mediaTypes ?? []) : []
    callback(permission === 'media' && types.length > 0 && isTrustedUrl(details.requestingUrl))
  })
  ses.setPermissionCheckHandler(
    (_contents, permission, origin, details) =>
      (permission === 'media' || permission === ('speaker-selection' as string)) &&
      isTrustedUrl(origin || details.requestingUrl || '')
  )
}

/** The window shows Sage's interface and can never be steered anywhere else. */
export function lockNavigation(contents: WebContents): void {
  contents.on('will-navigate', (event) => {
    if (!isTrustedUrl(event.url)) event.preventDefault()
  })
  contents.on('will-attach-webview', (event) => event.preventDefault())
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
}
