/**
 * MyCal's icon: a half sun with three rays on a horizon, and two shorter lines under it, on a rounded
 * tile. The drawing is on a square of 1024. Each theme colors it its own way, for light and for dark.
 *
 * The window draws the icon as SVG and as the picture for the Dock from the same shapes and colors.
 */
import type { ThemeName } from './settings'

/** The square the shapes are drawn on. */
export const ICON_SIZE = 1024

/** The tile, to the edges of the square. */
export const TILE =
  'M0 416C0 270.386 0 197.58 28.3383 141.962C53.2654 93.0403 93.0403 53.2654 141.962 28.3383C197.58 0 270.386 0 416 0H608C753.614 0 826.42 0 882.038 28.3383C930.96 53.2654 970.735 93.0403 995.662 141.962C1024 197.58 1024 270.386 1024 416V608C1024 753.614 1024 826.42 995.662 882.038C970.735 930.96 930.96 970.735 882.038 995.662C826.42 1024 753.614 1024 608 1024H416C270.386 1024 197.58 1024 141.962 995.662C93.0403 970.735 53.2654 930.96 28.3383 882.038C0 826.42 0 753.614 0 608V416Z'

/** The half sun and its three rays. The sun is a ring: fill it by the even-odd rule. */
export const SUN =
  'M512.822 351.314C651.841 351.314 768.459 446.945 800.593 576H876.597C895.661 576 911.116 590.551 911.116 608.5C911.116 626.449 895.661 641 876.597 641H150.636C131.571 641 116.116 626.449 116.116 608.5C116.116 590.551 131.571 576 150.636 576H225.054C257.187 446.946 373.804 351.315 512.822 351.314ZM512.822 415.908C409.823 415.909 322.455 483.072 292.212 576H733.434C703.19 483.072 615.822 415.908 512.822 415.908ZM801.89 281.837C814.502 269.225 834.952 269.224 847.564 281.837C860.177 294.45 860.177 314.899 847.564 327.512L782.512 392.564C769.899 405.177 749.45 405.177 736.837 392.564C724.224 379.952 724.225 359.502 736.837 346.89L801.89 281.837ZM176.837 276.837C189.45 264.224 209.899 264.225 222.512 276.837L287.564 341.89C300.177 354.502 300.177 374.952 287.564 387.564C274.952 400.177 254.502 400.177 241.89 387.564L176.837 322.512C164.225 309.899 164.224 289.45 176.837 276.837ZM512.297 103C530.134 103 544.594 117.46 544.594 135.297V227.294C544.594 245.131 530.134 259.591 512.297 259.591C494.46 259.591 480 245.131 480 227.294V135.297C480 117.46 494.46 103 512.297 103Z'

/** The two lines under the horizon. */
export const LINES =
  'M613.438 831C629.829 831 643.115 845.551 643.115 863.5C643.115 881.449 629.829 896 613.438 896H413.793C397.403 896 384.115 881.449 384.115 863.5C384.115 845.551 397.403 831 413.793 831H613.438ZM734.842 704C753.771 704 769.116 718.551 769.116 736.5C769.116 754.449 753.771 769 734.842 769H292.391C273.461 769 258.116 754.449 258.116 736.5C258.116 718.551 273.461 704 292.391 704H734.842Z'

/** The horizon. In the original it is one shape with the sun; drawn over it, it can have a color of its own. */
export const HORIZON = { x: 116.116, y: 576, width: 795, height: 65, radius: 32.5 }

export interface IconColors {
  /** The tile. One solid color: no gradients. */
  ground: string
  /** The horizon and the lines under it. */
  land: string
  /** The sun and its rays. */
  sun: string
}

export type IconPair = Record<'light' | 'dark', IconColors>

/** Each theme's icon, for a light and a dark Mac. */
export const ICONS: Record<ThemeName, IconPair> = {
  // All in ink: black on paper, white on the dark ground.
  classic: {
    light: { ground: '#f7f7f5', land: '#1f1f1f', sun: '#1f1f1f' },
    dark: { ground: '#191919', land: '#f2f2f2', sun: '#f2f2f2' },
  },
  // A deep blue on a day sky; at night a warm light on the deep blue of the dark side.
  daylight: {
    light: { ground: '#9fcbf5', land: '#1e3f9e', sun: '#1e3f9e' },
    dark: { ground: '#14224f', land: '#ffc98a', sun: '#ffc98a' },
  },
  // One violet for everything.
  pebble: {
    light: { ground: '#ece8f2', land: '#6a4bd8', sun: '#6a4bd8' },
    dark: { ground: '#15121c', land: '#a58cff', sun: '#a58cff' },
  },
  // Bottle green on an ivory dial; at night mint on green-black.
  dial: {
    light: { ground: '#ece6d6', land: '#1f5c4a', sun: '#1f5c4a' },
    dark: { ground: '#0c1b17', land: '#73c2a3', sun: '#73c2a3' },
  },
}

/**
 * A pair as one set of colors that follows the page: each color is the light one on a light page and the
 * dark one on a dark page. For an icon drawn in the page, not for a canvas.
 */
export const forThePage = ({ light, dark }: IconPair): IconColors => ({
  ground: `light-dark(${light.ground}, ${dark.ground})`,
  land: `light-dark(${light.land}, ${dark.land})`,
  sun: `light-dark(${light.sun}, ${dark.sun})`,
})

/** How much of the square the tile takes in the Dock: macOS icons leave room around their shape. */
const DOCK_SHARE = 824 / ICON_SIZE

/* oxlint-disable unicorn/no-array-fill-with-reference-type -- `fill` here is the canvas's, which takes a shape; the rule reads it as an array's. */
/**
 * Draws the icon as the Dock shows it, on a square of `px` pixels: the tile with room around it and a
 * soft shadow under it, as macOS icons have, and a faint light along its upper edge.
 */
export function drawDockIcon(pen: CanvasRenderingContext2D, px: number, { ground, land, sun }: IconColors): void {
  const scale = (px / ICON_SIZE) * DOCK_SHARE
  const inset = (px * (1 - DOCK_SHARE)) / 2
  pen.clearRect(0, 0, px, px)
  pen.save()
  pen.translate(inset, inset)
  pen.scale(scale, scale)
  const tile = new Path2D(TILE)
  pen.save()
  pen.shadowColor = 'rgb(0 0 0 / 0.28)'
  pen.shadowBlur = px * 0.03
  pen.shadowOffsetY = px * 0.012
  pen.fillStyle = ground
  pen.fill(tile)
  pen.restore()
  // The light of the upper edge, inside the tile only.
  pen.save()
  pen.clip(tile)
  const light = pen.createLinearGradient(0, 0, 0, ICON_SIZE * 0.5)
  light.addColorStop(0, 'rgb(255 255 255 / 0.16)')
  light.addColorStop(1, 'rgb(255 255 255 / 0)')
  pen.strokeStyle = light
  pen.lineWidth = 14
  pen.stroke(tile)
  pen.restore()
  pen.fillStyle = sun
  pen.fill(new Path2D(SUN), 'evenodd')
  pen.fillStyle = land
  pen.fill(new Path2D(LINES))
  pen.beginPath()
  pen.roundRect(HORIZON.x, HORIZON.y, HORIZON.width, HORIZON.height, HORIZON.radius)
  pen.fill()
  pen.restore()
}
