export type SectionId =
  | "appearance"
  | "notifications"
  | "vision"
  | "integrations"
  | "data"
  | "about";

export type PageId =
  | "appearance"
  | "gallery"
  | "editor"
  | "notifications"
  | "server"
  | "sampling"
  | "media"
  | "integrations"
  | "trainers"
  | "data"
  | "storage"
  | "about"
  | "performance";

/** A page of the Settings dialog, for opening it there. */
export interface SettingsPageTarget {
  section: SectionId;
  page: PageId;
}
