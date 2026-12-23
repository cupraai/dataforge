import { classNames } from "@/shared/lib/classNames";

/** Column titles of the list; `timed` adds Duration, which only videos and audio have. */
export function GalleryListHeader({ timed }: { timed: boolean }) {
  const number = "gallery-list-header__cell gallery-list-header__cell--num";
  return (
    <div
      className={classNames("gallery-list-header", timed && "gallery-list-header--timed")}
      aria-hidden="true"
    >
      <span />
      <span />
      <span className="gallery-list-header__cell">Name</span>
      <span />
      <span className="gallery-list-header__cell gallery-list-header__cell--caption">Caption</span>
      <span className={`${number} gallery-list-header__cell--characters`}>Characters</span>
      <span className={number}>Dimensions</span>
      {timed && <span className={number}>Duration</span>}
      <span className={number}>File size</span>
      <span className={`${number} gallery-list-header__cell--modified`}>Modified</span>
    </div>
  );
}
