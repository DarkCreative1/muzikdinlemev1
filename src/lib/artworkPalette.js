const paletteCache = new Map()

export function getArtworkPalette(src) {
  if (!src) return Promise.resolve(null)
  if (paletteCache.has(src)) return paletteCache.get(src)

  const palettePromise = new Promise((resolve) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = 32
        canvas.height = 32
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) return resolve(null)
        context.drawImage(image, 0, 0, canvas.width, canvas.height)
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
        const buckets = new Float32Array(36)
        let visibleWeight = 0
        let chromaticWeight = 0
        let saturationTotal = 0

        for (let index = 0; index < pixels.length; index += 4) {
          const red = pixels[index]
          const green = pixels[index + 1]
          const blue = pixels[index + 2]
          const alpha = pixels[index + 3] / 255
          if (alpha < 0.08) continue
          visibleWeight += alpha

          const maximum = Math.max(red, green, blue)
          const minimum = Math.min(red, green, blue)
          const delta = maximum - minimum
          const saturation = maximum === 0 ? 0 : delta / maximum
          if (saturation < 0.14 || maximum < 32 || minimum > 248) continue

          let hue
          if (maximum === red) hue = ((green - blue) / delta) % 6
          else if (maximum === green) hue = (blue - red) / delta + 2
          else hue = (red - green) / delta + 4
          hue = (hue * 60 + 360) % 360
          buckets[Math.floor(hue / 10) % buckets.length] += saturation * alpha
          chromaticWeight += alpha
          saturationTotal += saturation * alpha
        }

        const colorCoverage = visibleWeight > 0 ? chromaticWeight / visibleWeight : 0
        if (colorCoverage < 0.035) {
          resolve({ hue: 220, saturation: 0 })
          return
        }

        const strongest = buckets.indexOf(Math.max(...buckets))
        const averageSaturation = saturationTotal / chromaticWeight
        const surfaceSaturation = Math.round(Math.min(38, colorCoverage * (12 + averageSaturation * 34)))
        resolve({
          hue: Math.round((strongest * 10 + 5) % 360),
          saturation: surfaceSaturation,
        })
      } catch {
        resolve(null)
      }
    }
    image.onerror = () => resolve(null)
    image.src = src
  })
  paletteCache.set(src, palettePromise)
  return palettePromise
}
