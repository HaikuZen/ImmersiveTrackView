// The player's controls: play and pause, the scrubber, where it is, the speed, and back to the bird's-eye view.

import { type PlayerState, SPEEDS } from "../player/track-player.ts";
import type { Route } from "../track/route.ts";
import { formatDistance, formatElevation } from "./format.ts";

export interface PlayerBarActions {
  readonly onPlay: () => void;
  readonly onPause: () => void;
  readonly onSeek: (distance: number) => void;
  readonly onSpeed: (speed: number) => void;
  readonly onOverview: () => void;
}

export class PlayerBar {
  private readonly play: HTMLButtonElement;
  private readonly scrubber: HTMLInputElement;
  private readonly position: HTMLElement;
  private readonly speed: HTMLSelectElement;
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

    this.speed.replaceChildren(...SPEEDS.map((value) => new Option(`${value}×`, String(value), value === 1, value === 1)));
    this.play.addEventListener("click", () => (this.isPlaying ? actions.onPause() : actions.onPlay()));
    this.scrubber.addEventListener("pointerdown", () => (this.isScrubbing = true));
    window.addEventListener("pointerup", () => (this.isScrubbing = false));
    this.scrubber.addEventListener("input", () => actions.onSeek(Number(this.scrubber.value)));
    this.speed.addEventListener("change", () => actions.onSpeed(Number(this.speed.value)));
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
    this.container.hidden = false;
  }

  update(state: PlayerState): void {
    const route = this.route;
    if (route === null) return;
    this.isPlaying = state.isPlaying;
    this.play.textContent = state.isPlaying ? "❚❚" : "▶";
    this.play.setAttribute("aria-label", state.isPlaying ? "Pause" : "Play");
    if (!this.isScrubbing) this.scrubber.value = String(state.distance);
    this.speed.value = String(state.speed);
    const elevation = route.pointAt(state.distance).elevation;
    this.position.textContent = `${formatDistance(state.distance)} / ${formatDistance(route.length)}${elevation === null ? "" : ` · ${formatElevation(elevation)}`}`;
  }
}
