export function GalleryListHeader() {
  return (
    <div className="gallery-list-header" aria-hidden="true">
      <span />
      <span />
      <span className="gallery-list-header__cell">Name</span>
      <span />
      <span className="gallery-list-header__cell gallery-list-header__cell--caption">Caption</span>
      <span className="gallery-list-header__cell gallery-list-header__cell--num gallery-list-header__cell--c1">
        Dimensions
      </span>
      <span className="gallery-list-header__cell gallery-list-header__cell--num gallery-list-header__cell--c2">
        Length
      </span>
      <span className="gallery-list-header__cell gallery-list-header__cell--num gallery-list-header__cell--c3">
        File size
      </span>
      <span className="gallery-list-header__cell gallery-list-header__cell--num gallery-list-header__cell--c4">
        Modified
      </span>
    </div>
  );
}
