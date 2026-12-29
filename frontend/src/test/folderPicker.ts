import { within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

/** Opens a subfolder inside the current folder, making it the active destination. */
export async function pickSubfolder(user: UserEvent, picker: HTMLElement, name: string) {
  const folders = within(picker).getByRole("region", { name: "Folders" });
  await user.click(await within(folders).findByRole("button", { name: new RegExp(`^${name}`) }));
}
