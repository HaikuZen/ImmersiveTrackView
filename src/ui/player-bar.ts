// The player's controls: play and pause, the scrubber, where it is, the speed, and back to the bird's-eye view.

import { FIXED_SPEEDS, type Pace, type PlayerState, type PlayerView, RECORDED_SPEEDS } from "../player/track-player.ts";
import type { Route } from "../track/route.ts";
import { formatDistance, formatDuration, formatElevation } from "./format.ts";

export interface PlayerBarActions {
  readonly onPlay: () => void;
  readonly onPause: () => void;
  readonly onSeek: (distance: number) => void;
  readonly onPace: (pace: Pace) => void;
  readonly onOverview: () => void;
  readonly onView: (view: PlayerView) => void;
  readonly onPlayFromHere: () => void;
}

export class PlayerBar {
  private readonly play: HTMLButtonElement;
  private readonly scrubber: HTMLInputElement;
  private readonly position: HTMLElement;
  private readonly speed: HTMLSelectElement;
  private readonly fromHere: HTMLButtonElement;
  private readonly viewButtons: Record<PlayerView, HTMLButtonElement>;
  private route: Route | null = null;
  /** While the user drags the scrubber, the player's updates leave it alone. */
  private isScrubbing = false;
  private isPlaying = false;

  constructor(
    private readonly container: HTMLElement,
    actions: PlayerBarActions,
  ) {
    this.play = container.querySelector("#play")!;
    this.scrubber = container.querySelector("#scrubber")!;
    this.position = container.querySelector("#position")!;
    this.speed = container.querySelector("#speed")!;
    const overview = container.querySelector<HTMLButtonElement>("#overview")!;
    this.fromHere = container.querySelector("#from-here")!;
    this.viewButtons = { chase: container.querySelector("#view-chase")!, overhead: container.querySelector("#view-overhead")! };
    for (const [view, button] of Object.entries(this.viewButtons) as [PlayerView, HTMLButtonElement][]) {
      button.addEventListener("click", () => actions.onView(view));
    }
    this.fromHere.addEventListener("click", actions.onPlayFromHere);

    this.play.addEventListener("click", () => (this.isPlaying ? actions.onPause() : actions.onPlay()));
    this.scrubber.addEventListener("pointerdown", () => (this.isScrubbing = true));
    window.addEventListener("pointerup", () => (this.isScrubbing = false));
    this.scrubber.addEventListener("input", () => actions.onSeek(Number(this.scrubber.value)));
    this.speed.addEventListener("change", () => {
      const [kind, multiple] = this.speed.value.split(":");
      actions.onPace({ kind: kind === "recorded" ? "recorded" : "fixed", multiple: Number(multiple) });
    });
    overview.addEventListener("click", actions.onOverview);
    // Space plays and pauses, unless a control has the keyboard.
    window.addEventListener("keydown", (event) => {
      if (event.code !== "Space" || this.route === null || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLButtonElement) return;
      event.preventDefault();
      if (this.isPlaying) actions.onPause();
      else actions.onPlay();
    });
  }

  /** Shows the bar for a newly loaded route. */
  show(route: Route): void {
    this.route = route;
    this.scrubber.max = String(route.length);
    this.scrubber.step = "any";
    // The recorded pace only for a track with times, listed first.
    const group = (label: string, kind: Pace["kind"], multiples: readonly number[]) => {
      const element = document.createElement("optgroup");
      element.label = label;
      element.append(...multiples.map((multiple) => new Option(`${multiple}×`, `${kind}:${multiple}`)));
      return element;
    };
    const fixed = group("Fixed speed (1× = 144 km/h)", "fixed", FIXED_SPEEDS);
    this.speed.replaceChildren(...(route.elapsed === null ? [fixed] : [group("Recorded pace", "recorded", RECORDED_SPEEDS), fixed]));
    this.container.hidden = false;
  }

  update(state: PlayerState): void {
    const route = this.route;
    if (route === null) return;
    this.isPlaying = state.isPlaying;
    this.play.textContent = state.isPlaying ? "❚❚" : "▶";
    this.play.setAttribute("aria-label", state.isPlaying ? "Pause" : "Play");
    if (!this.isScrubbing) this.scrubber.value = String(state.distance);
    this.speed.value = `${state.pace.kind}:${state.pace.multiple}`;
    for (const [view, button] of Object.entries(this.viewButtons) as [PlayerView, HTMLButtonElement][]) {
      button.setAttribute("aria-pressed", String(view === state.view && !state.isViewAdjusted));
    }
    this.fromHere.hidden = state.isPlaying || !state.userMovedCamera;
    const elevation = route.pointAt(state.distance).elevation;
    const parts = [`${formatDistance(state.distance)} / ${formatDistance(route.length)}`];
    if (elevation !== null) parts.push(formatElevation(elevation));
    if (state.elapsed !== null) parts.push(formatDuration(state.elapsed * 1000));
    this.position.textContent = parts.join(" · ");
  }
}
