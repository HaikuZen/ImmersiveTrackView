import { expect, it } from "vitest";
import { formatDistance, formatDuration, formatElevation, plural } from "../../src/ui/format.ts";

it("reads distances, durations, elevations and counts", () => {
  expect(formatDistance(849.6)).toBe("850 m");
  expect(formatDistance(12_440)).toBe("12.4 km");
  expect(formatDistance(152_700)).toBe("153 km");
  expect(formatDuration(45 * 60_000)).toBe("45 min");
  expect(formatDuration(185 * 60_000)).toBe("3 h 05 min");
  expect(formatElevation(2249.6)).toBe("2,250 m");
  expect(plural(1, "waypoint")).toBe("1 waypoint");
  expect(plural(3, "waypoint")).toBe("3 waypoints");
});
