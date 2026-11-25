// The loaded track's name and numbers.

import type { Track, TrackStats } from "../track/track.ts";
import { formatDistance, formatDuration, formatElevation, plural } from "./format.ts";

export function renderStats(container: HTMLElement, track: Track, stats: TrackStats, fileName: string): void {
  const rows: [string, string][] = [["Distance", formatDistance(stats.distance)]];
  if (stats.ascent !== null && stats.descent !== null) rows.push(["Climb", `↑ ${formatElevation(stats.ascent)}  ↓ ${formatElevation(stats.descent)}`]);
  if (stats.minimumElevation !== null && stats.maximumElevation !== null) {
    rows.push(["Elevation", `${formatElevation(stats.minimumElevation)} – ${formatElevation(stats.maximumElevation)}`]);
  }
  if (stats.duration !== null) rows.push(["Time", formatDuration(stats.duration)]);
  if (stats.movingTime !== null) rows.push(["Moving", formatDuration(stats.movingTime)]);
  const segments = track.segments.length > 1 ? `, ${track.segments.length} segments` : "";
  const waypoints = track.waypoints.length > 0 ? `, ${plural(track.waypoints.length, "waypoint")}` : "";
  rows.push(["Points", `${stats.pointCount.toLocaleString("en")}${segments}${waypoints}`]);

  const title = document.createElement("h2");
  title.textContent = track.name ?? fileName;
  const subtitle = document.createElement("p");
  subtitle.textContent = track.source === "route" ? `${fileName} · planned route` : fileName;
  const list = document.createElement("dl");
  for (const [label, value] of rows) {
    const term = document.createElement("dt");
    term.textContent = label;
    const definition = document.createElement("dd");
    definition.textContent = value;
    list.append(term, definition);
  }
  container.replaceChildren(title, subtitle, list);
  container.hidden = false;
}
