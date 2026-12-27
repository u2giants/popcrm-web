// What may be stored as a customer logo. A logo is shown on every screen that
// names the customer, so files and addresses are checked before they are saved.

const EXTENSION_BY_TYPE = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
])

export const LOGO_FILE_ACCEPT = [...EXTENSION_BY_TYPE.keys()].join(',')
export const LOGO_FILE_TYPE_MESSAGE = 'Choose a PNG, JPEG or WebP image'

/** The stored file extension, or null when this type of file may not be a logo. */
export function logoFileExtension(file: File): string | null {
  return EXTENSION_BY_TYPE.get(file.type) ?? null
}

const IMAGE_PATH = /\.(png|jpe?g|webp|gif|avif)$/i
const IMAGE_LOAD_TIMEOUT_MS = 10_000

function imageLoads(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const image = new Image()
    const timer = setTimeout(() => resolve(false), IMAGE_LOAD_TIMEOUT_MS)
    const finish = (loaded: boolean) => {
      clearTimeout(timer)
      resolve(loaded)
    }
    image.onload = () => finish(true)
    image.onerror = () => finish(false)
    image.src = url
  })
}

/** Why this address cannot be a logo, or null when it can. */
export async function logoUrlProblem(value: string): Promise<string | null> {
  const url = URL.canParse(value) ? new URL(value) : null
  if (url?.protocol !== 'https:') return 'Enter a full image address that starts with https://'
  if (IMAGE_PATH.test(url.pathname) || (await imageLoads(url.href))) return null
  return 'That address did not open as an image'
}
