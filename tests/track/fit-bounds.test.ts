import { describe, expect, it } from "vitest";
import { WORLD_SIZE_AT_ZOOM_0, fitBounds, geographicPosition, worldPosition } from "../../src/track/fit-bounds.ts";

describe("worldPosition", () => {
  it("puts the equator and the prime meridian in the middle, and goes back", () => {
    expect(worldPosition(0, 0)).toEqual([0.5, 0.5]);
    const [x, y] = worldPosition(46.5, 11.8);
    expect(geographicPosition(x, y).latitude).toBeCloseTo(46.5, 9);
    expect(geographicPosition(x, y).longitude).toBeCloseTo(11.8, 9);
  });
});

describe("fitBounds", () => {
  it("fits the longer side of the bounds to the screen", () => {
    // A square of the world 1/1024 a side: 800 × 2^z / 1024 px on screen.
    const bounds = { south: geographicPosition(0, 0.5 + 1 / 2048).latitude, north: geographicPosition(0, 0.5 - 1 / 2048).latitude, west: -360 / 2048, east: 360 / 2048 };
    const fitted = fitBounds(bounds, { width: 1000, height: 800, padding: 0 });
    // The height, 800 px, is the tighter side.
    expect(WORLD_SIZE_AT_ZOOM_0 * 2 ** fitted.zoom / 1024).toBeCloseTo(800, 6);
    expect(fitted.latitude).toBeCloseTo(0, 9);
    expect(fitted.longitude).toBeCloseTo(0, 9);
  });

  it("keeps the track clear of a panel and centres it in the rest", () => {
    // Wide enough that the width decides the zoom.
    const bounds = { south: 46.48, north: 46.55, west: 11.66, east: 11.96 };
    const plain = fitBounds(bounds, { width: 1280, height: 800 });
    const beside = fitBounds(bounds, { width: 1280, height: 800, inset: { right: 320 } });
    expect(beside.zoom).toBeLessThan(plain.zoom);
    // The camera's centre moves right, so the track sits left of it, out of the panel's way.
    expect(beside.longitude).toBeGreaterThan(plain.longitude);
    const pixels = (beside.longitude - (bounds.west + bounds.east) / 2) / 360 * WORLD_SIZE_AT_ZOOM_0 * 2 ** beside.zoom;
    expect(pixels).toBeCloseTo(160, 6);
  });

  it("does not come closer than the maximum zoom for a short track", () => {
    expect(fitBounds({ south: 46.5, north: 46.5001, west: 11.8, east: 11.8001 }, { width: 1280, height: 800 }).zoom).toBe(16);
    expect(fitBounds({ south: 46.5, north: 46.5, west: 11.8, east: 11.8 }, { width: 1280, height: 800 }, 15).zoom).toBe(15);
  });
});
