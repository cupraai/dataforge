// jsdom has no modal lifecycle, so native focus containment and inertness go untested here.
const dialogs: HTMLDialogElement[] = [];
const openers = new WeakMap<HTMLDialogElement, Element | null>();
/** Chrome lets `cancel` be refused once per user activation; Escape itself is not one. */
let activated = true;

HTMLDialogElement.prototype.showModal = function () {
  if (this.open) return;
  openers.set(this, document.activeElement);
  this.open = true;
  // jsdom requires tabindex for programmatic focus, unlike native dialog elements.
  this.tabIndex = -1;
  dialogs.push(this);
};

HTMLDialogElement.prototype.close = function () {
  if (!this.open) return;
  this.open = false;
  const index = dialogs.indexOf(this);
  if (index !== -1) dialogs.splice(index, 1);
  const opener = openers.get(this);
  if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  this.dispatchEvent(new Event("close"));
};

window.addEventListener("pointerdown", () => {
  activated = true;
});

window.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") {
    activated = true;
    return;
  }
  // Native cancel follows keydown, after menus or editors have had a chance to prevent it.
  queueMicrotask(() => {
    if (event.defaultPrevented) return;
    const dialog = dialogs.filter((entry) => entry.open && entry.isConnected).at(-1);
    if (!dialog || dialog.getAttribute("closedby") === "none") return;
    const cancelable = activated;
    activated = false;
    if (dialog.dispatchEvent(new Event("cancel", { cancelable }))) dialog.close();
  });
});
