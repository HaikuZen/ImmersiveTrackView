// The elevation along the way: where the player is, and a place to click or
// drag to go there. Hovering shows the place on the map.

import type { Route } from "../track/route.ts";
import { formatDistance, formatElevation } from "./format.ts";

export interface ElevationProfileActions {
  /** A click or a drag on the profile: go to this distance. */
  readonly onSeek: (distance: number) => void;
  /** The pointer over the profile at this distance, or null when it leaves. */
  readonly onHover: (distance: number | null) => void;
}

/** The track's orange, one step darker so it sits in the lightness band on the dark panel (validated). */
const LINE_COLOR = "#e8740a";
const AREA_COLOR = "rgb(232 116 10 / 0.16)";
/** The player's place: the blue of the marker pin on the map, a step lighter for the dark panel (validated). */
const POSITION_COLOR = "#4f8df7";
const SURFACE_COLOR = "#1c1e24";
const GRID_COLOR = "rgb(255 255 255 / 0.12)";
const TEXT_COLOR = "#b8bcc6";
const HOVER_COLOR = "rgb(255 255 255 / 0.55)";
/** A flat track still gets this much height on the scale, in metres, so a few metres don't look like a mountain. */
const MINIMUM_RANGE = 40;
const TICK_STEPS = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000];

/** The vertical scale: a clean range around the elevations and the gridlines to draw. */
export function elevationScale(minimum: number, maximum: number): { low: number; high: number; ticks: number[] } {
  const middle = (minimum + maximum) / 2;
  const range = Math.max(maximum - minimum, MINIMUM_RANGE);
  const step = TICK_STEPS.find((candidate) => range / candidate <= 3) ?? 5000;
  const low = Math.floor((middle - range / 2 - range * 0.08) / step) * step;
  const high = Math.ceil((middle + range / 2 + range * 0.08) / step) * step;
  const ticks: number[] = [];
  for (let tick = low; tick <= high + 1e-9; tick += step) ticks.push(tick);
  return { low, high, ticks };
}

export class ElevationProfile {
  private readonly context: CanvasRenderingContext2D;
  private route: Route | null = null;
  /** The elevation at each column of the plot, null where the track has none. */
  private columns: (number | null)[] = [];
  private scale = { low: 0, high: 1, ticks: [] as number[] };
  /** The profile without the position and the hover: drawn once a size, then copied each frame. */
  private base: OffscreenCanvas | null = null;
  private position = 0;
  private hover: number | null = null;
  private isDragging = false;
  private readonly plot = { left: 46, right: 6, top: 6, bottom: 6 };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly tooltip: HTMLElement,
    private readonly actions: ElevationProfileActions,
  ) {
    this.context = canvas.getContext("2d")!;
    new ResizeObserver(() => this.layout()).observe(canvas);
    canvas.addEventListener("pointerdown", (event) => {
      if (this.route === null) return;
      this.isDragging = true;
      canvas.setPointerCapture(event.pointerId);
      actions.onSeek(this.distanceAt(event.offsetX));
    });
    canvas.addEventListener("pointermove", (event) => {
      if (this.route === null) return;
      const distance = this.distanceAt(event.offsetX);
      if (this.isDragging) actions.onSeek(distance);
      this.setHover(distance, event.offsetX);
    });
    const end = () => (this.isDragging = false);
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
    canvas.addEventListener("pointerleave", () => this.setHover(null, 0));
  }

  /** Shows the route's profile; hidden (false) when the track has no elevations. */
  show(route: Route): boolean {
    const elevations = route.points.flatMap((point) => (point.elevation === null ? [] : [point.elevation]));
    if (elevations.length < 2) {
      this.route = null;
      this.canvas.hidden = true;
      return false;
    }
    this.route = route;
    this.position = 0;
    this.scale = elevationScale(Math.min(...elevations), Math.max(...elevations));
    this.canvas.hidden = false;
    const minimum = Math.round(Math.min(...elevations));
    const maximum = Math.round(Math.max(...elevations));
    this.canvas.setAttribute("aria-label", `Elevation profile, from ${minimum} m to ${maximum} m over ${formatDistance(route.length)}. Click or drag to go to a place.`);
    this.layout();
    return true;
  }

  setPosition(distance: number): void {
    if (this.position === distance) return;
    this.position = distance;
    this.draw();
  }

  private get width(): number {
    return this.canvas.clientWidth;
  }

  private get height(): number {
    return this.canvas.clientHeight;
  }

  private distanceAt(x: number): number {
    const route = this.route!;
    const share = (x - this.plot.left) / (this.width - this.plot.left - this.plot.right);
    return Math.min(Math.max(share, 0), 1) * route.length;
  }

  private xAt(distance: number): number {
    return this.plot.left + (distance / this.route!.length) * (this.width - this.plot.left - this.plot.right);
  }

  private yAt(elevation: number): number {
    const { low, high } = this.scale;
    return this.plot.top + (1 - (elevation - low) / (high - low)) * (this.height - this.plot.top - this.plot.bottom);
  }

  /** Sizes the canvas for the screen's pixels and draws the base again. */
  private layout(): void {
    const route = this.route;
    if (route === null || this.width === 0) return;
    const ratio = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(this.width * ratio);
    this.canvas.height = Math.round(this.height * ratio);
    const plotWidth = Math.max(2, Math.round(this.width - this.plot.left - this.plot.right));
    this.columns = Array.from({ length: plotWidth + 1 }, (_, column) => route.pointAt((column / plotWidth) * route.length).elevation);

    const base = new OffscreenCanvas(this.canvas.width, this.canvas.height);
    const context = base.getContext("2d")!;
    context.scale(ratio, ratio);
    context.font = "11px system-ui, sans-serif";
    context.textBaseline = "middle";
    context.textAlign = "right";
    // Gridlines, recessive, with their elevations beside them in the text colour.
    for (const tick of this.scale.ticks) {
      const y = Math.round(this.yAt(tick)) + 0.5;
      context.strokeStyle = GRID_COLOR;
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(this.plot.left, y);
      context.lineTo(this.width - this.plot.right, y);
      context.stroke();
      context.fillStyle = TEXT_COLOR;
      context.fillText(formatElevation(tick), this.plot.left - 6, y);
    }
    // The area under the line, a light wash, then the line.
    const points = this.columns.flatMap((elevation, column) => (elevation === null ? [] : [[this.plot.left + column, this.yAt(elevation)] as const]));
    const bottom = this.height - this.plot.bottom;
    context.beginPath();
    context.moveTo(points[0]![0], bottom);
    for (const [x, y] of points) context.lineTo(x, y);
    context.lineTo(points[points.length - 1]![0], bottom);
    context.closePath();
    context.fillStyle = AREA_COLOR;
    context.fill();
    context.beginPath();
    points.forEach(([x, y], index) => (index === 0 ? context.moveTo(x, y) : context.lineTo(x, y)));
    context.strokeStyle = LINE_COLOR;
    context.lineWidth = 2;
    context.lineJoin = "round";
    context.lineCap = "round";
    context.stroke();
    this.base = base;
    this.draw();
  }

  private elevationAt(distance: number): number | null {
    const column = Math.round((distance / this.route!.length) * (this.columns.length - 1));
    return this.columns[Math.min(Math.max(column, 0), this.columns.length - 1)] ?? null;
  }

  /** The base, then the player's place and the hover's crosshair over it. */
  private draw(): void {
    if (this.route === null || this.base === null) return;
    const context = this.context;
    const ratio = this.canvas.width / Math.max(1, this.width);
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    context.drawImage(this.base, 0, 0);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);

    if (this.hover !== null) {
      const x = Math.round(this.xAt(this.hover)) + 0.5;
      context.strokeStyle = HOVER_COLOR;
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(x, this.plot.top);
      context.lineTo(x, this.height - this.plot.bottom);
      context.stroke();
    }

    const x = this.xAt(this.position);
    context.strokeStyle = POSITION_COLOR;
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(x, this.plot.top);
    context.lineTo(x, this.height - this.plot.bottom);
    context.stroke();
    const elevation = this.elevationAt(this.position);
    if (elevation !== null) {
      // The dot, with a ring of the surface so it reads over the line.
      context.beginPath();
      context.arc(x, this.yAt(elevation), 5, 0, 2 * Math.PI);
      context.fillStyle = POSITION_COLOR;
      context.fill();
      context.lineWidth = 2;
      context.strokeStyle = SURFACE_COLOR;
      context.stroke();
    }
  }

  private setHover(distance: number | null, x: number): void {
    this.hover = distance;
    this.actions.onHover(distance);
    if (distance === null) {
      this.tooltip.hidden = true;
    } else {
      const elevation = this.elevationAt(distance);
      this.tooltip.textContent = elevation === null ? formatDistance(distance) : `${formatDistance(distance)} · ${formatElevation(elevation)}`;
      this.tooltip.hidden = false;
      // Above the pointer, kept inside the profile's width.
      const half = this.tooltip.offsetWidth / 2;
      this.tooltip.style.left = `${Math.min(Math.max(x, half), this.width - half)}px`;
    }
    this.draw();
  }
}
