import { describe, expect, it } from "vitest";
import { type Track, lineIdentity } from "../../src/track/track.ts";

const track = (points: [number, number][][], name: string | null = null): Track => ({
  name,
  source: "track",
  waypoints: [],
  segments: points.map((segment) => segment.map(([latitude, longitude]) => ({ latitude, longitude, elevation: null, time: null }))),
});

describe("lineIdentity", () => {
  const corvara = track([[[46.5428, 11.8655], [46.5455, 11.869], [46.5478, 11.8718]]]);
  const ortisei = track([[[46.5728, 11.662], [46.5737, 11.6665], [46.5745, 11.67]]]);

  it("is the same for the same points, whatever the track's name", () => {
    expect(lineIdentity(track([[[46.5428, 11.8655], [46.5455, 11.869], [46.5478, 11.8718]]], "Morning walk"))).toBe(lineIdentity(corvara));
  });

  it("differs for other points: another file of the same name never shows the old line", () => {
    expect(lineIdentity(ortisei)).not.toBe(lineIdentity(corvara));
  });

  it("differs for a single point moved a little, or for the same points split into segments", () => {
    const moved = track([[[46.5428, 11.8655], [46.5455, 11.86901], [46.5478, 11.8718]]]);
    const split = track([[[46.5428, 11.8655], [46.5455, 11.869]], [[46.5478, 11.8718]]]);
    expect(lineIdentity(moved)).not.toBe(lineIdentity(corvara));
    expect(lineIdentity(split)).not.toBe(lineIdentity(corvara));
  });
});
