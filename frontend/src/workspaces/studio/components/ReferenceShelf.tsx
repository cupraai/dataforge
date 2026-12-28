import { memo, type CSSProperties } from "react";
import { LOADABLE_KINDS } from "@/entities/asset/model/loadableKind";
import { notice } from "@/entities/project/editorNotice";
import { useSearchPopup } from "@/shared/hooks/useSearchPopup";
import { iconPlus } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { MAX_STUDIO_REFERENCES } from "@/shared/constants";
import type { ComfyMediaKind, GalleryItem } from "@/shared/types";
import { Icon } from "@/shared/ui/Icon";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import { KIND_TITLES, KINDS } from "@/workspaces/studio/lib/kinds";
import { referencesFor } from "@/workspaces/studio/lib/newStory";
import { FolderFiles } from "./FolderFiles";
import { ReferenceTile } from "./ReferenceTile";
import { StudioPopover } from "./StudioPopover";

interface ReferenceShelfProps {
  /** The numbers of the prompts that use each reference, by its id. */
  uses: ReadonlyMap<string, readonly number[]>;
}

/** The project's references, by the media type a workflow takes them in. */
export const ReferenceShelf = memo(function ReferenceShelf({ uses }: ReferenceShelfProps) {
  const { references } = useStudio();
  const empty = references.length === 0;
  return (
    <section
      className="studio-shelf"
      aria-label="References"
      style={{ "--count": Math.max(1, references.length) } as CSSProperties}
    >
      {KINDS.map((kind) => {
        const own = references.filter((reference) => reference.kind === kind);
        if (own.length === 0 && !empty) return null;
        return (
          <div
            key={kind}
            className="studio-shelf__group"
            role="group"
            aria-label={KIND_TITLES[kind]}
          >
            <h3>
              {KIND_TITLES[kind]} <span>{own.length}</span>
            </h3>
            <div className="studio-shelf__tiles">
              {own.map((reference) => (
                <ReferenceTile
                  key={reference.id}
                  reference={reference}
                  usedIn={uses.get(reference.id) ?? NOWHERE}
                />
              ))}
              {empty && <AddReferences kind={kind} />}
            </div>
          </div>
        );
      })}
      {empty ? (
        <p className="studio-shelf__none">
          <b>No references yet</b>
          Images, videos and sounds that your prompts can draw on.
        </p>
      ) : (
        <div className="studio-shelf__group studio-shelf__group--add">
          <AddReferences />
        </div>
      )}
    </section>
  );
});

const NOWHERE: readonly number[] = [];

function AddReferences({ kind }: { kind?: ComfyMediaKind }) {
  const { editor, say } = useStudio();
  const popup = useSearchPopup();

  // The panel stays open: a project starts with several of them.
  const add = (item: GalleryItem) => {
    if (editor.read().references.length >= MAX_STUDIO_REFERENCES) {
      say(notice.refusal(`A project holds up to ${MAX_STUDIO_REFERENCES} references.`));
      return;
    }
    editor.edit((story) => ({
      ...story,
      references: [...story.references, ...referencesFor([item], story.references)],
    }));
  };

  return (
    /* oxlint-disable-next-line
       jsx-a11y/no-static-element-interactions
       -- catches Escape from the trigger and panel */
    <div
      ref={popup.rootRef}
      className={classNames("studio-reference", kind && "studio-reference--first")}
      onKeyDown={popup.handleRootKeyDown}
    >
      <button
        type="button"
        className="studio-reference__main studio-reference__add"
        aria-label={kind ? `Add ${LOADABLE_KINDS[kind].many}` : "Add references"}
        {...popup.triggerProps}
        aria-haspopup="dialog"
      >
        <span className="studio-reference__plus">
          <Icon icon={kind ? LOADABLE_KINDS[kind].icon : iconPlus} />
        </span>
        <span className="studio-reference__name">
          <b>Add</b>
        </span>
      </button>
      <StudioPopover
        popup={popup}
        label="Add references"
        placement={kind ? "bottom-start" : "bottom-end"}
        className="studio-popover--files"
      >
        <FolderFiles popup={popup} title="Add references" startsWith={kind} onPick={add} />
      </StudioPopover>
    </div>
  );
}
