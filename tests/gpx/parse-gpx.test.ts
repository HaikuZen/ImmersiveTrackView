// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { GpxError, parseGpx } from "../../src/gpx/parse-gpx.ts";
import { distance, trackStats } from "../../src/track/track.ts";

/** One thousandth of a degree of latitude, in metres. */
const MILLIDEGREE = distance({ latitude: 0, longitude: 0 }, { latitude: 0.001, longitude: 0 });

const gpx11 = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">${body}</gpx>`;

const point = (latitude: number, elevation: number | null, seconds: number | null, tag = "trkpt") =>
  `<${tag} lat="${latitude}" lon="11.8">${elevation === null ? "" : `<ele>${elevation}</ele>`}${seconds === null ? "" : `<time>${new Date(Date.UTC(2026, 6, 1, 8, 0, seconds)).toISOString()}</time>`}</${tag}>`;

describe("parseGpx", () => {
  it("reads a recorded hike: its segments, elevations, times, waypoints and name", () => {
    const track = parseGpx(
      gpx11(`
        <metadata><name>File name</name></metadata>
        <wpt lat="46.5" lon="11.8"><ele>2200</ele><name>Hut</name></wpt>
        <trk><name>Morning hike</name>
          <trkseg>${point(46.5, 2000, 0)}${point(46.501, 2010, 60)}${point(46.502, 2020, 120)}</trkseg>
          <trkseg>${point(46.51, 2100, 600)}${point(46.511, 2090, 660)}</trkseg>
        </trk>`),
    );
    expect(track.name).toBe("Morning hike");
    expect(track.source).toBe("track");
    expect(track.segments.map((segment) => segment.length)).toEqual([3, 2]);
    expect(track.segments[0]![1]).toEqual({ latitude: 46.501, longitude: 11.8, elevation: 2010, time: Date.UTC(2026, 6, 1, 8, 1, 0) });
    expect(track.waypoints).toEqual([{ latitude: 46.5, longitude: 11.8, elevation: 2200, name: "Hut" }]);
  });

  it("takes the routes when there is no track, as a planned GPX 1.0 file has", () => {
    const track = parseGpx(`<gpx version="1.0" xmlns="http://www.topografix.com/GPX/1/0"><name>Plan</name>
      <rte>${point(46.5, null, null, "rtept")}${point(46.6, null, null, "rtept")}</rte></gpx>`);
    expect(track.source).toBe("route");
    expect(track.name).toBe("Plan");
    expect(track.segments[0]!.map((p) => p.latitude)).toEqual([46.5, 46.6]);
    expect(track.segments[0]![0]!.elevation).toBeNull();
    expect(track.segments[0]![0]!.time).toBeNull();
  });

  it("reads a file whose elements carry a namespace prefix", () => {
    const track = parseGpx(`<gpx:gpx xmlns:gpx="http://www.topografix.com/GPX/1/1"><gpx:trk><gpx:trkseg>
      <gpx:trkpt lat="1" lon="2"/><gpx:trkpt lat="1.001" lon="2"/></gpx:trkseg></gpx:trk></gpx:gpx>`);
    expect(track.segments[0]).toHaveLength(2);
  });

  it("leaves out points with no place on the map, repeats of one place, and segments of one point", () => {
    const track = parseGpx(
      gpx11(`<trk>
        <trkseg><trkpt lat="1" lon="2"/><trkpt lat="1" lon="2"/><trkpt lat="91" lon="2"/><trkpt lat="x" lon="2"/><trkpt lon="2"/><trkpt lat="1.001" lon="2"/></trkseg>
        <trkseg><trkpt lat="5" lon="5"/></trkseg>
      </trk>`),
    );
    expect(track.segments).toHaveLength(1);
    expect(track.segments[0]!.map((p) => p.latitude)).toEqual([1, 1.001]);
  });

  it("says why a file cannot be read", () => {
    const kind = (text: string) => {
      try {
        parseGpx(text);
      } catch (error) {
        return error instanceof GpxError ? error.kind : "other";
      }
      return "read";
    };
    expect(kind("<gpx><trk>")).toBe("notXML");
    expect(kind("not xml at all")).toBe("notXML");
    expect(kind(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document/></kml>`)).toBe("notGPX");
    expect(kind(gpx11(`<trk><trkseg>${point(1, null, null)}</trkseg></trk>`))).toBe("noPoints");
    expect(kind(gpx11(`<wpt lat="1" lon="2"/>`))).toBe("noPoints");
  });
});

describe("trackStats", () => {
  it("measures the distance along the segments, not across the gap between them", () => {
    const track = parseGpx(gpx11(`<trk><trkseg>${point(0, null, null)}${point(0.001, null, null)}${point(0.002, null, null)}</trkseg><trkseg>${point(1, null, null)}${point(1.001, null, null)}</trkseg></trk>`));
    const stats = trackStats(track);
    expect(stats.distance).toBeCloseTo(3 * MILLIDEGREE, 3);
    expect(MILLIDEGREE).toBeCloseTo(111.19, 1);
    expect(stats.bounds).toEqual({ south: 0, west: 11.8, north: 1.001, east: 11.8 });
    expect(stats.pointCount).toBe(5);
    expect(stats.ascent).toBeNull();
    expect(stats.duration).toBeNull();
  });

  it("counts the climb and the descent without the GPS noise", () => {
    // Up 100 m with a 2 m wobble on the way, then down 40 m.
    const elevations = [1000, 1002, 1000, 1050, 1048, 1100, 1060];
    const track = parseGpx(gpx11(`<trk><trkseg>${elevations.map((e, i) => point(i * 0.001, e, null)).join("")}</trkseg></trk>`));
    const stats = trackStats(track);
    expect(stats.ascent).toBe(100);
    expect(stats.descent).toBe(40);
    expect(stats.minimumElevation).toBe(1000);
    expect(stats.maximumElevation).toBe(1100);
  });

  it("tells the moving time from the time standing still", () => {
    // 111 m in a minute, then ten minutes in one place, then 111 m in a minute.
    const track = parseGpx(gpx11(`<trk><trkseg>${point(0, null, 0)}${point(0.001, null, 60)}${point(0.001000001, null, 660)}${point(0.002, null, 720)}</trkseg></trk>`));
    const stats = trackStats(track);
    expect(stats.duration).toBe(720_000);
    expect(stats.movingTime).toBe(120_000);
  });
});
