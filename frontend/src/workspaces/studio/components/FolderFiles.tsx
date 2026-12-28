import { useEffect, useMemo, useState } from "react";
import { LOADABLE_KINDS, loadableKind } from "@/entities/asset/model/loadableKind";
import { MediaTileGrid } from "@/entities/asset/ui/MediaTileGrid";
import type { useSearchPopup } from "@/shared/hooks/useSearchPopup";
import { iconArrowLeft } from "@/shared/icons";
import { folderLeafName } from "@/shared/lib/folderPath";
import type { ComfyMediaKind, GalleryItem } from "@/shared/types";
import { IconButton } from "@/shared/ui/IconButton";
import { SearchInput } from "@/shared/ui/SearchInput";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import { KIND_TITLES, KINDS } from "@/workspaces/studio/lib/kinds";

const COLUMNS = 3;

interface FolderFilesProps {
  popup: ReturnType<typeof useSearchPopup>;
  title: string;
  /** Leaves only one kind to choose from. */
  only?: ComfyMediaKind;
  startsWith?: ComfyMediaKind;
  onPick: (item: GalleryItem) => void;
  /** Leads back to where the files were asked for. */
  onBack?: () => void;
}

/** The files of the project's folder that are no references yet, to pick from by picture. */
export function FolderFiles({ popup, title, only, startsWith, onPick, onBack }: FolderFilesProps) {
  const { files, folder, references } = useStudio();
  const [chosen, setChosen] = useState<ComfyMediaKind | "all">(only ?? startsWith ?? "all");
  const kind = only ?? chosen;
  const { needle, activeOf, setActive, listId, optionId, searchRef, searchProps } = popup;

  // Shown in a panel that was open already, which has given its focus away.
  useEffect(() => searchRef.current?.focus(), [searchRef]);

  const free = useMemo(() => {
    const taken = new Set(references.map(({ file }) => file));
    return [...(files ?? [])].flatMap(([name, item]) =>
      // A take becomes a reference in Focus, where it can be looked at.
      loadableKind(item.file.media_type) && !taken.has(name) && !name.includes("/") ? item : [],
    );
  }, [files, references]);
  const matches = useMemo(
    () =>
      free.filter(
        ({ file }) =>
          (kind === "all" || loadableKind(file.media_type) === kind) &&
          file.name.toLowerCase().includes(needle),
      ),
    [free, kind, needle],
  );

  const what = kind === "all" ? "files" : LOADABLE_KINDS[kind].many;
  let emptyText = `This folder has no other ${what}.`;
  if (files === null) emptyText = "Reading the folder...";
  else if (needle) emptyText = `No ${what} match.`;

  return (
    <>
      <div className="studio-popover__head">
        {onBack && (
          <IconButton
            icon={iconArrowLeft}
            label="Back"
            size="xs"
            variant="ghost"
            onClick={onBack}
          />
        )}
        <h4>{title}</h4>
        <span>{folderLeafName(folder)}</span>
      </div>
      <SearchInput
        ref={searchRef}
        label="Search files"
        placeholder="Search files"
        {...searchProps({
          count: matches.length,
          columns: COLUMNS,
          onPick: (index) => onPick(matches[index]),
        })}
      />
      {!only && (
        <SegmentedControl
          label="Type"
          size="sm"
          stretch
          value={chosen}
          options={[
            { value: "all", label: "All" },
            ...KINDS.map((value) => ({ value, label: KIND_TITLES[value] })),
          ]}
          onChange={(value) => {
            setChosen(value);
            setActive(0);
          }}
        />
      )}
      <div className="studio-popover__files">
        <MediaTileGrid
          items={matches}
          value={null}
          active={activeOf(matches.length)}
          listId={listId}
          optionId={optionId}
          label="Files of the folder"
          columns={COLUMNS}
          emptyText={emptyText}
          onActivate={setActive}
          onPick={onPick}
        />
      </div>
    </>
  );
}
