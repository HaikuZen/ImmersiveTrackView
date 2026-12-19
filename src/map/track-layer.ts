// The track on the map: the line, and pins at the start, the end and the waypoints.

import { ImmersiveMapPin, PinImageFactory, type ImmersiveMap } from "@artembobkin/immersive-map";
import { lineIdentity, type Track } from "../track/track.ts";

const SOURCE = "track";
/** A dark edge under the line, so it reads on snow, forest and asphalt alike. */
const OUTLINE_LAYER = "track-outline";
const LINE_LAYER = "track-line";
const LINE_COLOR: [number, number, number, number] = [1, 0.55, 0.1, 1];
const OUTLINE_COLOR: [number, number, number, number] = [0.12, 0.1, 0.08, 1];

/** Pin ids: the start, the end, the player's marker, then the waypoints from WAYPOINT_PIN_ID up. */
const START_PIN_ID = 1;
const END_PIN_ID = 2;
export const MARKER_PIN_ID = 3;
/** Where the pointer is on the elevation profile, while it is there. */
const HOVER_PIN_ID = 4;
const WAYPOINT_PIN_ID = 100;

const START_COLOR = "rgb(46, 160, 67)";
const END_COLOR = "rgb(207, 45, 45)";
const WAYPOINT_COLOR = "rgb(46, 51, 61)";
const MARKER_COLOR = "rgb(37, 99, 235)";
const HOVER_COLOR = "rgb(120, 126, 138)";

/** A round picture: a disc of `color` with a white glyph drawn by `glyph` in a unit square. */
function markerImage(color: string, glyph: (context: OffscreenCanvasRenderingContext2D) => void, size = 128): OffscreenCanvas {
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext("2d")!;
  context.fillStyle = color;
  context.fillRect(0, 0, size, size);
  context.save();
  context.translate(size * 0.25, size * 0.25);
  context.scale(size * 0.5, size * 0.5);
  context.fillStyle = "white";
  glyph(context);
  context.restore();
  return canvas;
}

/** A triangle pointing right: go. */
const startImage = () =>
  markerImage(START_COLOR, (context) => {
    context.beginPath();
    context.moveTo(0.12, 0);
    context.lineTo(1, 0.5);
    context.lineTo(0.12, 1);
    context.closePath();
    context.fill();
  });

/** A chequered flag's squares: the finish. */
const endImage = () =>
  markerImage(END_COLOR, (context) => {
    for (let row = 0; row < 4; row++) {
      for (let column = 0; column < 4; column++) {
        if ((row + column) % 2 === 0) context.fillRect(column / 4, row / 4, 1 / 4, 1 / 4);
      }
    }
  });

/** A white dot: where the player is. */
const markerDot = () =>
  markerImage(MARKER_COLOR, (context) => {
    context.beginPath();
    context.arc(0.5, 0.5, 0.42, 0, 2 * Math.PI);
    context.fill();
  });

/** A grey dot: the place under the pointer on the profile. */
const hoverDot = () =>
  markerImage(HOVER_COLOR, (context) => {
    context.beginPath();
    context.arc(0.5, 0.5, 0.42, 0, 2 * Math.PI);
    context.fill();
  });

let hoverPinShown = false;

/** Shows the profile's pointer on the map at `coordinate`, or takes it away with null. */
export function showHoverPin(map: ImmersiveMap, coordinate: { latitude: number; longitude: number } | null): void {
  if (coordinate === null) {
    if (hoverPinShown) map.pins.remove(HOVER_PIN_ID);
    hoverPinShown = false;
  } else if (hoverPinShown) {
    map.pins.move(HOVER_PIN_ID, coordinate);
  } else {
    map.pins.add(ImmersiveMapPin.make({ id: HOVER_PIN_ID, coordinate, image: hoverDot(), drawPriority: 4, screenSizeScale: 0.7 }));
    hoverPinShown = true;
  }
}

/** Draws `track`, taking the place of the one before. */
export function showTrack(map: ImmersiveMap, track: Track): void {
  map.layers.register(SOURCE, {
    // Named by its points: the map's disk cache keeps a line under its name.
    identity: lineIdentity(track),
    polylines: track.segments.map((segment, index) => ({
      id: index + 1,
      coordinates: segment.map((point) => ({ latitude: point.latitude, longitude: point.longitude })),
    })),
  });
  map.layers.upsert([
    { id: OUTLINE_LAYER, source: SOURCE, polylineStyle: { color: OUTLINE_COLOR, widthPoints: 7 } },
    { id: LINE_LAYER, source: SOURCE, polylineStyle: { color: LINE_COLOR, widthPoints: 4 } },
  ]);

  const first = track.segments[0]![0]!;
  const lastSegment = track.segments[track.segments.length - 1]!;
  const last = lastSegment[lastSegment.length - 1]!;
  const pins = [
    ImmersiveMapPin.make({ id: START_PIN_ID, coordinate: first, image: startImage(), drawPriority: 2 }),
    ImmersiveMapPin.make({ id: END_PIN_ID, coordinate: last, image: endImage(), drawPriority: 1 }),
    // The player moves it; it starts on the start, and draws over everything.
    ImmersiveMapPin.make({ id: MARKER_PIN_ID, coordinate: first, image: markerDot(), drawPriority: 3, screenSizeScale: 0.8 }),
    ...track.waypoints.map((waypoint, index) =>
      ImmersiveMapPin.make({ id: WAYPOINT_PIN_ID + index, coordinate: waypoint, image: PinImageFactory.number(index + 1, 128, WAYPOINT_COLOR) }),
    ),
  ];
  map.pins.set(pins);
  hoverPinShown = false;
}
