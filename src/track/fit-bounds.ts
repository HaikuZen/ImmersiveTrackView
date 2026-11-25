// The camera that shows a track's bounds whole, from straight above.

import type { Bounds } from "./track.ts";

/**
 * How wide the whole world is at zoom 0 on the flat map, in CSS pixels: one
 * zoom level more doubles it. Measured on ImmersiveMap 0.2.2 by dragging the
 * map (a drag keeps the ground under the pointer), and it agrees with the
 * core's pan constants (0.5 × 0.05 × 0.5 × 0.1 of the world a point at zoom 0).
 */
export const WORLD_SIZE_AT_ZOOM_0 = 800;

/** The area of the screen the track must fit in, in CSS pixels, and the margins kept clear around it. */
export interface Viewport {
  readonly width: number;
  readonly height: number;
  /** Space a panel covers on each side: the track fits in what is left. */
  readonly inset?: { readonly top?: number; readonly right?: number; readonly bottom?: number; readonly left?: number };
  /** Space kept free around the track inside the uncovered area. */
  readonly padding?: number;
}

export interface FittedCamera {
  readonly latitude: number;
  readonly longitude: number;
  readonly zoom: number;
}

/** Longitude and latitude to the flat map's world coordinates, both 0 to 1, y down. */
export function worldPosition(latitude: number, longitude: number): [number, number] {
  const limit = 85.05112878;
  const phi = (Math.max(-limit, Math.min(limit, latitude)) * Math.PI) / 180;
  return [(longitude + 180) / 360, (1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2];
}

export function geographicPosition(x: number, y: number): { latitude: number; longitude: number } {
  return { latitude: (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI, longitude: x * 360 - 180 };
}

/**
 * The centre and zoom from straight above, north up, that show `bounds`
 * whole in the part of the viewport no panel covers, at most `maximumZoom`
 * (a short track is not shown from the street). The centre moves with the
 * insets, so the track sits in the middle of the free area.
 */
export function fitBounds(bounds: Bounds, viewport: Viewport, maximumZoom = 16): FittedCamera {
  const inset = { top: 0, right: 0, bottom: 0, left: 0, ...viewport.inset };
  const padding = viewport.padding ?? 40;
  const freeWidth = Math.max(1, viewport.width - inset.left - inset.right - 2 * padding);
  const freeHeight = Math.max(1, viewport.height - inset.top - inset.bottom - 2 * padding);
  const [west, north] = worldPosition(bounds.north, bounds.west);
  const [east, south] = worldPosition(bounds.south, bounds.east);
  const spanX = Math.max(east - west, 1e-12);
  const spanY = Math.max(south - north, 1e-12);
  const zoom = Math.min(maximumZoom, Math.log2(Math.min(freeWidth / spanX, freeHeight / spanY) / WORLD_SIZE_AT_ZOOM_0));
  // The free area's middle is off the screen's by half the difference of the insets: the camera's centre moves the other way.
  const worldPerPixel = 1 / (WORLD_SIZE_AT_ZOOM_0 * 2 ** zoom);
  const centerX = (west + east) / 2 + ((inset.right - inset.left) / 2) * worldPerPixel;
  const centerY = (north + south) / 2 + ((inset.bottom - inset.top) / 2) * worldPerPixel;
  const center = geographicPosition(centerX, centerY);
  return { latitude: center.latitude, longitude: center.longitude, zoom };
}
