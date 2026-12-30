import { useMemo, useRef, useState, type DragEvent } from "react";
import { LOADABLE_KINDS } from "@/entities/asset/model/loadableKind";
import { MAX_STUDIO_ITEMS } from "@/shared/constants";
import { iconFileText } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Button } from "@/shared/ui/Button";
import { Dialog, DialogActions } from "@/shared/ui/Dialog";
import { TextArea } from "@/shared/ui/Field";
import { Select } from "@/shared/ui/Select";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import {
  findMediaTags,
  guessTagMapping,
  itemsFromParsedStory,
  parsedStoryCounts,
  parseStory,
} from "@/workspaces/studio/lib/parseStory";
import { countOf, workflowAt } from "@/workspaces/studio/lib/story";
import { addStoryItems } from "@/workspaces/studio/lib/storyActions";
import { WorkflowSelect } from "./WorkflowSelect";

const MAX_STORY_FILE_BYTES = 5 * 1024 * 1024;
const STORY_FILE_EXTENSION = /\.(md|markdown|txt)$/i;

interface PastePromptsDialogProps {
  /** Takes along a first prompt that is still being written, which the list then follows. */
  onBeforeAdd: () => void;
  onClose: () => void;
}

function isStoryFile(file: File): boolean {
  if (STORY_FILE_EXTENSION.test(file.name)) return true;
  if (file.type.startsWith("text/")) return true;
  return file.type === "" && !file.name.includes(".");
}

async function readTextFile(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file."));
    reader.readAsText(file);
  });
}

function hasDraggedFiles(event: DragEvent): boolean {
  return [...event.dataTransfer.types].includes("Files");
}

/** Turns a pasted list or Markdown story into parts and prompts at the end of the story. */
export function PastePromptsDialog({ onBeforeAdd, onClose }: PastePromptsDialogProps) {
  const studio = useStudio();
  const { editor, references, workflows } = studio;
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [draggingFile, setDraggingFile] = useState(false);
  const [tagOverrides, setTagOverrides] = useState<Record<string, string>>({});
  const story = editor.read();
  const [workflowId, setWorkflowId] = useState(() => workflowAt(story, story.items.length));
  const groups = workflows.get(workflowId)?.groups ?? [];

  const parsed = useMemo(() => parseStory(text), [text]);
  const counts = useMemo(() => parsedStoryCounts(parsed), [parsed]);
  const detectedTags = useMemo(() => findMediaTags(parsed), [parsed]);
  const guessedTags = useMemo(
    () => guessTagMapping(parsed, detectedTags, references),
    [detectedTags, parsed, references],
  );
  const effectiveTagMapping = useMemo(() => {
    const merged: Record<string, string> = {};
    for (const { tag } of detectedTags) {
      const chosen = tag in tagOverrides ? tagOverrides[tag] : (guessedTags[tag] ?? "");
      if (chosen) merged[tag] = chosen;
    }
    return merged;
  }, [detectedTags, guessedTags, tagOverrides]);

  const remaining = MAX_STUDIO_ITEMS - story.items.length;
  const tooMany = counts.items > remaining;
  const hasMappableReferences = detectedTags.some(({ kind }) =>
    references.some((reference) => reference.kind === kind),
  );

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    if (!isStoryFile(file)) {
      setFileError("Choose a Markdown (.md) or text (.txt) file.");
      return;
    }
    if (file.size > MAX_STORY_FILE_BYTES) {
      setFileError("This file is too large to paste (limit 5 MB).");
      return;
    }
    try {
      const loaded = await readTextFile(file);
      setText(loaded);
      setFileName(file.name);
      setFileError(null);
      setTagOverrides({});
    } catch {
      setFileError(`Could not read ${file.name}.`);
    }
  };

  const confirmLabel =
    counts.prompts === 0
      ? "Add"
      : counts.parts > 0
        ? `Add ${countOf(counts.prompts, "prompt")}, ${countOf(counts.parts, "part")}`
        : `Add ${countOf(counts.prompts, "prompt")}`;

  const previewSections = useMemo(() => {
    let number = 0;
    return parsed.sections.map((section) => ({
      part: section.part,
      prompts: section.prompts.map((prompt) => {
        number += 1;
        return {
          number,
          label: prompt.title || prompt.text.split("\n", 1)[0],
        };
      }),
    }));
  }, [parsed]);

  return (
    <Dialog
      title="Paste a story"
      description="Paste paragraphs, or paste or open a Markdown file with chapters (##), scenes (###), and fenced prompts."
      panelClassName="studio-paste-dialog"
      onClose={onClose}
      confirmDisabled={counts.prompts === 0 || tooMany}
      onConfirm={() => {
        onBeforeAdd();
        const items = itemsFromParsedStory(parsed, {
          workflowId,
          groups,
          references,
          tagMapping: effectiveTagMapping,
        });
        if (addStoryItems(studio, items)) onClose();
      }}
      footer={<DialogActions confirmLabel={confirmLabel} cancelLabel="Close" onCancel={onClose} />}
    >
      <div className="studio-paste-dialog__body">
        <div className="studio-paste-dialog__bar">
          <Button size="xs" icon={iconFileText} onClick={() => fileRef.current?.click()}>
            Open file...
          </Button>
          {fileName ? (
            <span className="studio-paste-dialog__file" title={fileName}>
              {fileName}
            </span>
          ) : (
            <span className="studio-paste-dialog__hint">or drop a .md / .txt file below</span>
          )}
          <input
            ref={fileRef}
            type="file"
            accept=".md,.markdown,.txt,text/markdown,text/plain"
            aria-label="Open Markdown or text file"
            hidden
            onChange={(event) => {
              void loadFile(event.currentTarget.files?.[0]);
              event.currentTarget.value = "";
            }}
          />
        </div>

        <TextArea
          aria-label="Story or prompts"
          className={classNames(draggingFile && "studio-paste-dialog__drop")}
          rows={counts.structured ? 6 : 9}
          value={text}
          placeholder={
            "## Chapter 1\n\n### 1. Dawn at the harbor\n\n```text\nA lighthouse at dawn, mist over the water.\n```\n\nOr paste one prompt per paragraph."
          }
          onChange={(event) => {
            const next = event.target.value;
            setText(next);
            setFileError(null);
            if (!next) setFileName(null);
          }}
          onDragOver={(event) => {
            if (!hasDraggedFiles(event)) return;
            event.preventDefault();
            event.stopPropagation();
            setDraggingFile(true);
          }}
          onDragLeave={() => setDraggingFile(false)}
          onDrop={(event) => {
            if (!hasDraggedFiles(event)) return;
            event.preventDefault();
            event.stopPropagation();
            setDraggingFile(false);
            void loadFile(event.dataTransfer.files[0]);
          }}
        />

        {fileError && (
          <p className="dialog__error" role="alert">
            {fileError}
          </p>
        )}

        {tooMany && (
          <p className="dialog__error" role="alert">
            A project holds up to {MAX_STUDIO_ITEMS} prompts and parts ({remaining} left; this story
            has {counts.items}).
          </p>
        )}

        {counts.structured && counts.prompts > 0 && (
          <section className="studio-paste-dialog__preview" aria-label="Storyboard preview">
            <div className="studio-paste-dialog__section-head">
              <span>Storyboard preview</span>
              <small>
                {counts.parts > 0
                  ? `${countOf(counts.parts, "part")}, ${countOf(counts.prompts, "prompt")}`
                  : countOf(counts.prompts, "prompt")}
              </small>
            </div>
            <div className="studio-paste-dialog__outline">
              {previewSections.map((section, sectionIndex) => (
                <div
                  key={`${section.part ?? "start"}-${sectionIndex}`}
                  className="studio-paste-dialog__group"
                >
                  {section.part !== null && (
                    <p className="studio-paste-dialog__part">{section.part}</p>
                  )}
                  <ol className="studio-paste-dialog__scenes">
                    {section.prompts.map((prompt) => (
                      <li key={prompt.number}>
                        <span className="studio-paste-dialog__num">{prompt.number}</span>
                        <span className="studio-paste-dialog__scene">{prompt.label}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          </section>
        )}

        {detectedTags.length > 0 &&
          (hasMappableReferences ? (
            <section className="studio-paste-dialog__tags" aria-label="Reference tags">
              <div className="studio-paste-dialog__section-head">
                <span>Reference tags</span>
                <small>Mapped tags become @mentions and plug in per scene</small>
              </div>
              <div className="studio-paste-dialog__tag-list">
                {detectedTags.map((entry) => {
                  const options = references.filter((reference) => reference.kind === entry.kind);
                  const selected = effectiveTagMapping[entry.tag] ?? "";
                  return (
                    <div key={entry.tag} className="studio-paste-dialog__tag-row">
                      <code className="studio-paste-dialog__tag">{entry.tag}</code>
                      <Select
                        aria-label={`Reference for ${entry.tag}`}
                        value={selected}
                        disabled={options.length === 0}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          setTagOverrides((current) => ({ ...current, [entry.tag]: value }));
                        }}
                      >
                        {options.length === 0 ? (
                          <option value="">
                            No {LOADABLE_KINDS[entry.kind].many} on the shelf
                          </option>
                        ) : (
                          <>
                            <option value="">Keep as {entry.tag}</option>
                            {options.map((reference) => (
                              <option key={reference.id} value={reference.id}>
                                @{reference.name}
                              </option>
                            ))}
                          </>
                        )}
                      </Select>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : (
            <p className="studio-paste-dialog__note">
              Found {detectedTags.map(({ tag }) => tag).join(", ")}. Add references on the shelf
              first to link them automatically, or import now and plug them in later.
            </p>
          ))}

        {workflows.size > 1 && (
          <div className="studio-paste-dialog__workflow">
            <span aria-hidden="true">Workflow</span>
            <WorkflowSelect
              value={workflowId}
              onChange={({ workflow }) => setWorkflowId(workflow.id)}
            />
          </div>
        )}
      </div>
    </Dialog>
  );
}
