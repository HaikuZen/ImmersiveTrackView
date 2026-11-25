import { describe, expect, it } from "vitest";
import { CameraPath, Route } from "../../src/track/route.ts";
import { type Track, distance } from "../../src/track/track.ts";

/** A thousandth of a degree of latitude, in metres. */
const STEP = distance({ latitude: 0, longitude: 0 }, { latitude: 0.001, longitude: 0 });

const northward = (count: number, elevation: (index: number) => number | null = () => null): Track => ({
  name: null,
  source: "track",
  waypoints: [],
  segments: [Array.from({ length: count }, (_, index) => ({ latitude: index * 0.001, longitude: 0, elevation: elevation(index), time: null }))],
});

describe("Route", () => {
  it("measures the way and finds the place at a distance between points", () => {
    const route = new Route(northward(5, (index) => 100 + 10 * index));
    expect(route.length).toBeCloseTo(4 * STEP, 6);
    const middle = route.pointAt(1.5 * STEP);
    expect(middle.latitude).toBeCloseTo(0.0015, 9);
    expect(middle.elevation).toBeCloseTo(115, 6);
    expect(route.pointAt(-10).latitude).toBe(0);
    expect(route.pointAt(1e9).latitude).toBeCloseTo(0.004, 12);
  });

  it("joins the segments, crossing the gap between them", () => {
    const track: Track = {
      name: null,
      source: "track",
      waypoints: [],
      segments: [
        [{ latitude: 0, longitude: 0, elevation: null, time: null }, { latitude: 0.001, longitude: 0, elevation: null, time: null }],
        [{ latitude: 0.003, longitude: 0, elevation: null, time: null }, { latitude: 0.004, longitude: 0, elevation: null, time: null }],
      ],
    };
    expect(new Route(track).length).toBeCloseTo(4 * STEP, 6);
  });

  it("knows the direction of travel", () => {
    const route = new Route(northward(10));
    expect(route.courseAt(3 * STEP)).toBeCloseTo(0, 9);
    const east = new Route({ ...northward(2), segments: [[{ latitude: 0, longitude: 0, elevation: null, time: null }, { latitude: 0, longitude: 0.01, elevation: null, time: null }]] });
    expect(east.courseAt(100)).toBeCloseTo(Math.PI / 2, 9);
  });

  it("finds the distance of the route's point nearest a place", () => {
    const route = new Route(northward(5));
    expect(route.nearestDistance({ latitude: 0.0025, longitude: 0.0003 })).toBeCloseTo(2.5 * STEP, 3);
    expect(route.nearestDistance({ latitude: -1, longitude: 0 })).toBe(0);
  });
});

describe("CameraPath", () => {
  it("smooths a zigzag but starts and ends on the track", () => {
    // North with a 20 m wobble east and west at every point.
    const wobble = 20 / (STEP * 1000);
    const track: Track = {
      ...northward(41),
      segments: [Array.from({ length: 41 }, (_, index) => ({ latitude: index * 0.001, longitude: index % 2 === 0 ? 0 : wobble, elevation: null, time: null }))],
    };
    const route = new Route(track);
    const path = new CameraPath(route, 2000, 400);
    expect(path.samples[0]).toEqual({ latitude: 0, longitude: 0 });
    expect(path.samples[path.samples.length - 1]!.latitude).toBeCloseTo(0.04, 9);
    const middle = path.samples.slice(10, -10).map((sample) => sample.longitude);
    // The raw line swings over the whole wobble; the smoothed one keeps near its middle.
    expect(Math.max(...middle) - Math.min(...middle)).toBeLessThan(wobble / 4);
  });

  it("gives the line ahead of a distance, starting where the camera is", () => {
    const route = new Route(northward(11));
    const path = new CameraPath(route, 2000, 0);
    const ahead = path.from(2.5 * path.spacing);
    expect(ahead[0]!.latitude).toBeCloseTo(route.pointAt(2.5 * path.spacing).latitude, 9);
    expect(ahead[1]).toEqual(path.samples[3]);
    expect(ahead[ahead.length - 1]).toEqual(path.samples[path.samples.length - 1]);
  });

  it("looks along the way, as a compass heading, also at the ends", () => {
    const north = new CameraPath(new Route(northward(11)));
    expect(north.headingAt(0)).toBeCloseTo(0, 9);
    expect(north.headingAt(north.route.length)).toBeCloseTo(0, 9);
    const east = new CameraPath(new Route({ ...northward(2), segments: [[{ latitude: 0, longitude: 0, elevation: null, time: null }, { latitude: 0, longitude: 0.01, elevation: null, time: null }]] }));
    expect(east.headingAt(500)).toBeCloseTo(Math.PI / 2, 6);
    expect(east.at(east.route.length).longitude).toBeCloseTo(0.01, 12);
  });

  it("spaces the samples out on a long route", () => {
    const route = new Route(northward(1001));
    expect(new CameraPath(route, 100).samples.length).toBeLessThanOrEqual(102);
  });
});
