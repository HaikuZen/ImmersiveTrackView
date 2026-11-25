import { expect, it } from "vitest";
import { elevationScale } from "../../src/ui/elevation-profile.ts";

it("rounds the profile's scale to clean gridlines around the elevations", () => {
  expect(elevationScale(1750, 2250)).toEqual({ low: 1600, high: 2400, ticks: [1600, 1800, 2000, 2200, 2400] });
  const hill = elevationScale(212, 348);
  expect(hill.low).toBeLessThanOrEqual(212);
  expect(hill.high).toBeGreaterThanOrEqual(348);
  expect(hill.ticks.length).toBeGreaterThanOrEqual(2);
  expect(hill.ticks.length).toBeLessThanOrEqual(5);
  expect(hill.ticks.every((tick) => tick % 50 === 0)).toBe(true);
});

it("keeps a flat track flat", () => {
  const flat = elevationScale(100, 103);
  expect(flat.high - flat.low).toBeGreaterThanOrEqual(40);
  expect(flat.low).toBeLessThanOrEqual(100);
  expect(flat.high).toBeGreaterThanOrEqual(103);
});
