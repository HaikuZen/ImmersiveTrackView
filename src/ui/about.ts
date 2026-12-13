/**
 * The About box: what the app is, its version and the map library's, and
 * the credits of the map's data. A modal dialog, closed by its button,
 * Escape, or a click outside it.
 */
export function installAbout(button: HTMLButtonElement, dialog: HTMLDialogElement): void {
  dialog.querySelector("#about-version")!.textContent = `Version ${__APP_VERSION__} · ImmersiveMap ${__MAP_VERSION__}`;
  button.addEventListener("click", () => dialog.showModal());
  dialog.querySelector("#about-close")!.addEventListener("click", () => dialog.close());
  // A click on the backdrop lands on the dialog itself, outside its box.
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) dialog.close();
  });
}
