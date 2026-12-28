import { formatTimecode } from "@/entities/edit/timecode";
import { Field, TextInput } from "@/shared/ui/Field";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { DiscardChangesDialog } from "@/shared/ui/DiscardChangesDialog";
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatApiError } from "@/shared/api/http";
import { classNames } from "@/shared/lib/classNames";
import { formatClockTime } from "@/shared/lib/format";
import { iconBookmark, iconHistory, iconRotateCcw, iconTrash2 } from "@/shared/icons";
import { Dialog } from "@/shared/ui/Dialog";
import { Icon } from "@/shared/ui/Icon";
import { useDiscardChanges } from "@/shared/hooks/useDiscardChanges";
import type { VideoProjectVersionSummary } from "@/shared/types";
import {
  deleteVideoProjectVersion,
  listVideoProjectVersions,
  saveVideoProjectVersion,
} from "@/entities/project/api/videoProjects";
import { type Project } from "@/workspaces/timeline/lib/timeline";
import { groupVersionsByDay } from "@/workspaces/timeline/lib/versionDays";

const VIDEO_PROJECT_VERSIONS_QUERY_KEY = ["video-project-versions"] as const;

interface VersionsDialogProps {
  project: Project;
  /** Replaces the timeline with the version; one undo step, saved like any edit. */
  onRestore: (version: VideoProjectVersionSummary) => Promise<void>;
  onClose: () => void;
}

/** Named versions and automatic checkpoints of this project, newest first. */
export function VersionsDialog({ project, onRestore, onClose }: VersionsDialogProps) {
  const queryClient = useQueryClient();
  const queryKey = [...VIDEO_PROJECT_VERSIONS_QUERY_KEY, project.id];
  const versions = useQuery({
    queryKey,
    queryFn: async () => (await listVideoProjectVersions(project.id)).versions,
  });
  const nameRef = useRef<HTMLInputElement>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const discard = useDiscardChanges({
    unsavedChanges: label !== "",
    busy: busy !== null,
    onNavigationDiscard: onClose,
  });

  const run = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey, exact: true });
      return true;
    } catch (caught) {
      setError(formatApiError(caught));
      return false;
    } finally {
      setBusy(null);
    }
  };
  const saveVersion = async () => {
    const trimmed = label.trim();
    if (!trimmed) return;
    if (await run("save", () => saveVideoProjectVersion(project, trimmed))) setLabel("");
  };

  const rows = versions.data ?? [];
  return (
    <Dialog
      title="Versions"
      role="dialog"
      panelClassName="video-versions-dialog"
      busy={busy !== null}
      suspended={discard.confirming}
      initialFocusRef={nameRef}
      onClose={() => {
        void discard.request(onClose);
      }}
    >
      <div className="video-versions-dialog__body">
        <Field label="Keep the edit as it is now">
          {(control) => (
            <div className="video-versions-dialog__save">
              <TextInput
                {...control}
                ref={nameRef}
                value={label}
                maxLength={80}
                placeholder="e.g. Before the music change"
                onChange={(event) => setLabel(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void saveVersion();
                  }
                }}
                disabled={busy !== null}
              />
              <Button
                variant="primary"
                busy={busy === "save"}
                disabled={busy !== null || !label.trim()}
                onClick={() => void saveVersion()}
              >
                Keep version
              </Button>
            </div>
          )}
        </Field>
        {versions.isPending ? (
          <p className="field__hint">Loading versions...</p>
        ) : versions.isError ? (
          <p className="dialog__error">{formatApiError(versions.error)}</p>
        ) : rows.length === 0 ? (
          <p className="field__hint">None yet.</p>
        ) : (
          <ul className="video-versions-dialog__list" aria-label="Versions">
            {groupVersionsByDay(rows).map((day) => (
              <li key={day.label} className="video-versions-dialog__day">
                <h3 className="video-versions-dialog__day-label">{day.label}</h3>
                <ul className="video-versions-dialog__day-list">
                  {day.versions.map((version) => {
                    const named = version.label !== null;
                    return (
                      <li
                        key={version.id}
                        className={classNames(
                          "video-versions-dialog__row",
                          named && "video-versions-dialog__row--named",
                        )}
                      >
                        <Icon
                          icon={named ? iconBookmark : iconHistory}
                          className="video-versions-dialog__kind"
                        />
                        <span className="video-versions-dialog__text">
                          <span className="video-versions-dialog__name">
                            {version.label ?? "Saved by itself"}
                          </span>
                          <span className="video-versions-dialog__meta">
                            {`${formatClockTime(version.created_at) ?? version.created_at}, ${formatTimecode(
                              version.duration,
                              project.frame_rate,
                            )}, ${version.clip_count} ${version.clip_count === 1 ? "clip" : "clips"}`}
                          </span>
                        </span>
                        <Button
                          icon={iconRotateCcw}
                          size="sm"
                          busy={busy === `restore-${version.id}`}
                          busyLabel="Restoring..."
                          disabled={busy !== null}
                          onClick={() =>
                            void discard.request(async () => {
                              if (await run(`restore-${version.id}`, () => onRestore(version)))
                                onClose();
                            })
                          }
                        >
                          Restore
                        </Button>
                        {named && (
                          <IconButton
                            icon={iconTrash2}
                            label={`Delete version ${version.label}`}
                            disabled={busy !== null}
                            onClick={() =>
                              void run(`delete-${version.id}`, () =>
                                deleteVideoProjectVersion(version.id),
                              )
                            }
                            size="xs"
                            variant="ghost"
                            tone="danger"
                          />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        )}
        <p className="field__hint">
          One is kept by itself every ten minutes of editing. Restoring is one step, so Undo brings
          the current edit back.
        </p>
        {error && <p className="dialog__error">{error}</p>}
      </div>
      {discard.promptProps && <DiscardChangesDialog {...discard.promptProps} />}
    </Dialog>
  );
}
