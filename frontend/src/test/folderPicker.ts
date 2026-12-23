import { within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

/** Picks a subfolder of the open folder, which the list opens beside, not in. */
export async function pickSubfolder(user: UserEvent, picker: HTMLElement, name: string) {
  await user.click(await within(picker).findByRole("button", { name: "Open Photos" }));
  await user.click(await within(picker).findByRole("button", { name: new RegExp(`^${name}`) }));
}
