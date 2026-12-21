import { describe, expect, it } from "vitest";
import { advancePlace, BASE_SPEED, cameraCenter, type Drive, type DriveRules, easeCamera, placeAt, secondsToEnd } from "../../src/player/drive.ts";
import { CameraPath, Route } from "../../src/track/route.ts";
import type { Track } from "../../src/track/track.ts";

/** A straight track north, a point every thousandth of a degree, one a minute when timed. */
const northward = (count: number, timed: boolean): Track => ({
  name: null,
  source: "track",
  waypoints: [],
  segments: [Array.from({ length: count }, (_, index) => ({ latitude: index * 0.001, longitude: 0, elevation: null, time: timed ? Date.UTC(2026, 0, 1, 0, index) : null }))],
});

const at = (route: Route, distance = 0): Drive => {
  const drive: Drive = { distance: 0, elapsed: 0, heading: 0, zoom: 17, pitch: 1, centerOffset: { latitude: 0, longitude: 0 } };
  placeAt(drive, route, distance);
  return drive;
};

const rules = (route: Route, overrides: Partial<DriveRules> = {}): DriveRules => ({
  route,
  cameraPath: new CameraPath(route),
  pace: { kind: "fixed", multiple: 1 },
  followsCourse: true,
  zoom: 17,
  pitch: 1,
  isViewAdjusted: false,
  headingOffset: 0,
  ...overrides,
});

describe("drive", () => {
  it("moves at the fixed pace and stops at the end", () => {
    const route = new Route(northward(50, false));
    const drive = at(route);
    advancePlace(drive, rules(route, { pace: { kind: "fixed", multiple: 2 } }), 1.5);
    expect(drive.distance).toBeCloseTo(1.5 * 2 * BASE_SPEED, 6);
    advancePlace(drive, rules(route), 1e6);
    expect(drive.distance).toBe(route.length);
  });

  it("reaches the end in the seconds it says are left, at either pace", () => {
    const route = new Route(northward(30, true));
    for (const pace of [{ kind: "fixed", multiple: 0.5 }, { kind: "recorded", multiple: 60 }] as const) {
      const drive = at(route, route.length / 3);
      const ruled = rules(route, { pace });
      const left = secondsToEnd(drive, ruled);
      advancePlace(drive, ruled, left - 1e-6);
      expect(drive.distance).toBeLessThan(route.length);
      advancePlace(drive, ruled, 2e-6);
      expect(drive.distance).toBeCloseTo(route.length, 3);
    }
  });

  it("eases the zoom and the peek's offset by half in a half-life, and leaves a user's zoom alone", () => {
    const route = new Route(northward(10, false));
    const drive = at(route);
    drive.zoom = 15;
    drive.centerOffset = { latitude: 0.002, longitude: 0 };
    easeCamera(drive, rules(route, { zoom: 17 }), 0.25);
    expect(drive.zoom).toBeCloseTo(16, 9);
    easeCamera(drive, rules(route), 0.35 - 0.25);
    expect(drive.centerOffset.latitude).toBeCloseTo(0.001, 9);
    expect(cameraCenter(drive, rules(route)).latitude).toBeCloseTo(0.001, 6);
    const adjusted = at(route);
    adjusted.zoom = 15;
    easeCamera(adjusted, rules(route, { isViewAdjusted: true }), 1);
    expect(adjusted.zoom).toBe(15);
  });
});
