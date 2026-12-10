/** Image helpers shared by both networks' publish paths. */

export interface PreparedImage {
  blob: Blob
  width: number
  height: number
  mime: string
}

/**
 * Downscale / recompress an image so it fits under `maxBytes`.
 * Keeps the original when it's already small enough and a web-safe format.
 */
export async function prepareImage(file: Blob, maxBytes: number, maxDimension = 2000): Promise<PreparedImage> {
  const bitmap = await createImageBitmap(file)
  const { width, height } = bitmap
  const safe = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
  if (safe && file.size <= maxBytes && Math.max(width, height) <= maxDimension * 2) {
    bitmap.close()
    return { blob: file, width, height, mime: file.type }
  }

  let scale = Math.min(1, maxDimension / Math.max(width, height))
  let quality = 0.9
  for (let attempt = 0; attempt < 8; attempt++) {
    const w = Math.max(1, Math.round(width * scale))
    const h = Math.max(1, Math.round(height * scale))
    const canvas = new OffscreenCanvas(w, h)
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(bitmap, 0, 0, w, h)
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
    if (blob.size <= maxBytes) {
      bitmap.close()
      return { blob, width: w, height: h, mime: 'image/jpeg' }
    }
    if (quality > 0.65) quality -= 0.1
    else scale *= 0.8
  }
  bitmap.close()
  throw new Error('Não consegui reduzir a imagem para o tamanho aceito.')
}

export async function videoDimensions(file: Blob): Promise<{ width: number; height: number } | undefined> {
  const url = URL.createObjectURL(file)
  try {
    return await new Promise((resolve) => {
      const v = document.createElement('video')
      v.preload = 'metadata'
      v.onloadedmetadata = () => resolve({ width: v.videoWidth, height: v.videoHeight })
      v.onerror = () => resolve(undefined)
      v.src = url
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function imageDimensions(file: Blob): Promise<{ width: number; height: number } | undefined> {
  try {
    const bmp = await createImageBitmap(file)
    const dims = { width: bmp.width, height: bmp.height }
    bmp.close()
    return dims
  } catch {
    return undefined
  }
}

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}
