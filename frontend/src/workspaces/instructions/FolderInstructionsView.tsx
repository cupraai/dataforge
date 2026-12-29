import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { openSearchPanel } from "@codemirror/search";
import type { ReactCodeMirrorRef } from "@uiw/react-codemirror";
import type { WorkspaceAction, WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import { folderLeafName } from "@/shared/lib/folderPath";
import { jobTypeIconFor, jobTypeLabelFor } from "@/entities/operation/jobMeta";
import { saveInstructionFile, type InstructionKind } from "@/entities/caption/folderInstructions";
import { formatApiError } from "@/shared/api/http";
import { CAPTION_RULES_FILENAME, SYSPROMPT_FILENAME } from "@/shared/constants";
import { useDiscardChanges } from "@/shared/hooks/useDiscardChanges";
import { useFolderInstructions } from "@/entities/caption/useFolderInstructions";
import { useTabList } from "@/shared/hooks/useTabList";
import {
  iconCheck,
  iconFileText,
  iconFolder,
  iconGitBranch,
  iconListChecks,
  iconLoader2,
  iconLock,
  iconSearch,
  iconTriangleAlert,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { INSTRUCTION_STATUS_LABELS } from "@/entities/caption/instructionFileState";
import {
  validateCaptionRulesDraft,
  validateSyspromptDraft,
} from "@/entities/caption/instructionValidation";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { useNotify } from "@/shared/notifications/notifications";
import type { GalleryItem, InstructionFileResponse, OperationId } from "@/shared/types";
import { Badge } from "@/shared/ui/Badge";
import { Button } from "@/shared/ui/Button";
import { CodeMirrorEditor } from "@/entities/caption/editor/CodeMirrorEditor";
import { DiscardChangesDialog } from "@/shared/ui/DiscardChangesDialog";
import { EmptyState } from "@/shared/ui/EmptyState";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { MarkdownEditor } from "@/entities/caption/editor/MarkdownEditor";
import { TabList } from "@/shared/ui/TabList";
import { TokenEstimate } from "@/shared/ui/TokenEstimate";
import { Tooltip } from "@/shared/ui/Tooltip";

interface InstructionDocument {
  label: string;
  filename: string;
  placeholder: string;
  formatLabel: string;
  readBy: OperationId;
  usedBy: ReadonlyArray<{ jobType: OperationId; when: string }>;
}

const DOCUMENTS: Record<InstructionKind, InstructionDocument> = {
  sysprompt: {
    label: "System prompt",
    filename: SYSPROMPT_FILENAME,
    placeholder: "# Caption instructions\n\nDescribe the subject, details, and caption format...",
    formatLabel: "Markdown",
    readBy: "auto_caption",
    usedBy: [
      { jobType: "auto_caption", when: "always" },
      { jobType: "verify_captions", when: "when asked" },
      { jobType: "edit_captions", when: "when asked" },
    ],
  },
  caption_rules: {
    label: "Caption rules",
    filename: CAPTION_RULES_FILENAME,
    placeholder: "No caption rules for this folder. Write YAML here, or start from the template.",
    formatLabel: "YAML",
    readBy: "check_caption_rules",
    usedBy: [{ jobType: "check_caption_rules", when: "always" }],
  },
};

const KINDS: readonly InstructionKind[] = ["sysprompt", "caption_rules"];
const SAVE_ORDER: readonly InstructionKind[] = ["caption_rules", "sysprompt"];
const NO_DRAFTS: Record<InstructionKind, string | null> = { sysprompt: null, caption_rules: null };

function lineCount(text: string): number {
  return text.length === 0 ? 0 : text.replace(/\n$/, "").split("\n").length;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/** Extracts live match counts for `match:` terms and word limits in `.captionrules`. */
function computeRuleMatches(
  yamlText: string,
  items: readonly GalleryItem[],
): Array<{ label: string; count: number }> {
  const hits: Array<{ label: string; count: number }> = [];
  const captioned = items.filter((item) => item.caption.description);
  const terms = [...yamlText.matchAll(/match:\s*\[?([^\]\n]+)/g)]
    .flatMap((match) => match[1].split(",").map((term) => term.trim().replace(/^["']|["']$/g, "")))
    .filter((term) => term.replace(/\*/g, "").length > 0);
  const seen = new Set<string>();
  for (const term of terms) {
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const pattern = new RegExp(
      `\\b${escapeRegex(term.replace(/\*$/, ""))}${term.endsWith("*") ? "\\w*" : ""}\\b`,
      "i",
    );
    const count = captioned.filter((item) => pattern.test(item.caption.description ?? "")).length;
    hits.push({ label: term, count });
  }
  const words = (limit: number) => `${limit} ${limit === 1 ? "word" : "words"}`;
  const minMatch = /^\s*min:\s*(\d+)/m.exec(yamlText);
  if (minMatch) {
    const min = Number(minMatch[1]);
    if (min > 0) {
      const count = captioned.filter(
        (item) => wordCount(item.caption.description ?? "") < min,
      ).length;
      hits.push({ label: `fewer than ${words(min)}`, count });
    }
  }
  const maxMatch = /^\s*max:\s*(\d+)/m.exec(yamlText);
  if (maxMatch) {
    const max = Number(maxMatch[1]);
    if (max > 0) {
      const count = captioned.filter(
        (item) => wordCount(item.caption.description ?? "") > max,
      ).length;
      hits.push({ label: `more than ${words(max)}`, count });
    }
  }
  return hits;
}

interface FolderInstructionsViewProps {
  folderPath: string;
  items: readonly GalleryItem[];
  doc: InstructionKind;
  onDocChange: (doc: InstructionKind) => void;
  onSaved: (kind: InstructionKind, saved: InstructionFileResponse) => void;
  onRequestJob: (jobType: OperationId) => void;
  transitionRef?: RefObject<WorkspaceTransition | null>;
}

export function FolderInstructionsView({
  folderPath,
  items,
  doc,
  onDocChange,
  onSaved,
  onRequestJob,
  transitionRef,
}: FolderInstructionsViewProps) {
  const { state, instructions, setFile, retry } = useFolderInstructions(folderPath);
  const notify = useNotify();
  const [drafts, setDrafts] = useState(NO_DRAFTS);
  const [inherit, setInherit] = useState<Record<InstructionKind, boolean>>({
    sysprompt: false,
    caption_rules: false,
  });
  const [errors, setErrors] = useState<Record<InstructionKind, string | null>>(NO_DRAFTS);
  const [saving, setSaving] = useState(false);
  const editorRefs = useRef<Record<InstructionKind, ReactCodeMirrorRef | null>>({
    sysprompt: null,
    caption_rules: null,
  });
  const tabs = useTabList(KINDS, doc, onDocChange);

  const openFind = useCallback(() => {
    const view = editorRefs.current[doc]?.view;
    if (!view) return;
    openSearchPanel(view);
  }, [doc]);

  const textOf = (kind: InstructionKind) => drafts[kind] ?? instructions?.[kind].text ?? "";
  const editedKinds = KINDS.filter(
    (kind) =>
      instructions !== null &&
      (textOf(kind) !== instructions[kind].text ||
        (drafts[kind] === "" && instructions[kind].has_file)),
  );
  const edited = editedKinds.length > 0;
  const unsavedNames = editedKinds.map((kind) => DOCUMENTS[kind].label.toLowerCase()).join(" and ");

  const resetAllDrafts = useCallback(() => {
    setDrafts(NO_DRAFTS);
    setInherit({ sysprompt: false, caption_rules: false });
    setErrors(NO_DRAFTS);
  }, []);

  const discard = useDiscardChanges({
    unsavedChanges: edited,
    busy: saving,
    onNavigationDiscard: resetAllDrafts,
    description: `Your changes to the ${unsavedNames} will be lost. This cannot be undone.`,
  });

  const { request: requestDiscard } = discard;
  const leave = useCallback(
    (action: WorkspaceAction) =>
      requestDiscard(async () => {
        if (edited) resetAllDrafts();
        await action();
      }),
    [edited, requestDiscard, resetAllDrafts],
  );

  useEffect(() => {
    if (!transitionRef) return;
    transitionRef.current = leave;
    return () => {
      if (transitionRef.current === leave) transitionRef.current = null;
    };
  }, [leave, transitionRef]);

  const setDraft = useCallback((kind: InstructionKind, value: string | null) => {
    setDrafts((current) => ({ ...current, [kind]: value }));
    setInherit((current) => ({ ...current, [kind]: false }));
    setErrors((current) => ({ ...current, [kind]: null }));
  }, []);

  const handleSave = async () => {
    if (saving || !edited) return;
    setSaving(true);
    try {
      for (const kind of SAVE_ORDER.filter((entry) => editedKinds.includes(entry))) {
        try {
          const saved = await saveInstructionFile(kind, folderPath, textOf(kind));
          setFile(kind, saved);
          setDraft(kind, null);
          onSaved(kind, saved);
          notify({ variant: "success", message: `${DOCUMENTS[kind].filename} saved.` });
        } catch (error) {
          setErrors((current) => ({ ...current, [kind]: formatApiError(error) }));
          onDocChange(kind);
          return;
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const viewOf = (kind: InstructionKind) => {
    const file = instructions?.[kind];
    const reverting = file?.has_file && inherit[kind] && file.parent_state !== null;
    const source = reverting ? file.parent_state : file?.state;
    const preview = Boolean(
      reverting ||
      (drafts[kind] === null && (!file?.has_file || file.state.status === "unreadable")),
    );
    return {
      file,
      source,
      preview,
      reverting,
      text: preview ? (source?.text ?? "") : textOf(kind),
    };
  };

  const currentView = viewOf(doc);
  const currentDetails = DOCUMENTS[doc];
  const currentEdited = editedKinds.includes(doc);
  const ruleMatches = useMemo(
    () => (doc === "caption_rules" ? computeRuleMatches(currentView.text, items) : []),
    [currentView.text, doc, items],
  );

  const renderEditor = (kind: InstructionKind) => {
    const { file, source, preview, reverting, text: visibleText } = viewOf(kind);
    if (!file || !source || !instructions) return null;
    const details = DOCUMENTS[kind];
    const locked = file.locked_by_job_id !== null;
    const localDraft = drafts[kind] !== null && !reverting;
    const hasEditedDraft = localDraft && editedKinds.includes(kind);
    const sourceError = !hasEditedDraft && source.message !== null;
    const draftError = hasEditedDraft
      ? kind === "sysprompt"
        ? validateSyspromptDraft(visibleText)
        : validateCaptionRulesDraft(visibleText)
      : null;
    const empty = preview && source.status === "missing";
    const editorProps = {
      ref: (instance: ReactCodeMirrorRef | null) => {
        editorRefs.current[kind] = instance;
      },
      id: `folder-instructions-${kind}-editor`,
      className: classNames("folder-instructions__editor", errors[kind] && "code-editor--error"),
      value: visibleText,
      placeholder: details.placeholder,
      "aria-label": details.label,
      "aria-invalid":
        errors[kind] !== null ||
        draftError !== null ||
        (!hasEditedDraft && source.status === "invalid"),
      editable: !saving && !locked && !preview,
      onChange: (value: string) => setDraft(kind, value),
    };

    const actions = locked ? null : (
      <div className="folder-instructions__banner-actions">
        {preview &&
          source.origin === "inherited" &&
          source.status !== "unreadable" &&
          !reverting && (
            <Button size="sm" disabled={saving} onClick={() => setDraft(kind, source.text)}>
              Customize for this folder
            </Button>
          )}
        {empty && (
          <Button
            size="sm"
            variant={kind === "sysprompt" ? "primary" : "secondary"}
            disabled={saving}
            onClick={() => setDraft(kind, "")}
          >
            Create instructions
          </Button>
        )}
        {file.has_file && file.parent_state && !reverting && (
          <Button
            size="sm"
            disabled={saving}
            onClick={() => {
              setDraft(kind, "");
              setInherit((current) => ({ ...current, [kind]: true }));
            }}
          >
            Use inherited instructions
          </Button>
        )}
        {source.status === "unreadable" && !localDraft && (
          <>
            <Button size="sm" disabled={saving} onClick={() => void retry()}>
              Retry
            </Button>
            {preview && (
              <Button size="sm" disabled={saving} onClick={() => setDraft(kind, "")}>
                {file.has_file ? "Replace unreadable file" : "Create local instructions"}
              </Button>
            )}
          </>
        )}
        {kind === "caption_rules" && textOf(kind).trim() === "" && !file.parent_state && (
          <Button
            size="sm"
            variant={empty ? "primary" : "secondary"}
            disabled={saving}
            onClick={() => setDraft(kind, instructions.caption_rules_template)}
          >
            Use template
          </Button>
        )}
      </div>
    );

    const showBanner =
      !empty &&
      (source.origin === "inherited" ||
        reverting ||
        localDraft ||
        sourceError ||
        locked ||
        Boolean(file.has_file && file.parent_relative_path));

    return (
      <>
        {showBanner && (
          <div className="folder-instructions__banner" role="group" aria-label="Instruction source">
            <div className="folder-instructions__banner-main">
              <div className="folder-instructions__banner-head">
                <Icon icon={iconGitBranch} className="folder-instructions__banner-icon" />
                <Tooltip content={source.source_path ?? undefined}>
                  <strong className="folder-instructions__banner-title">
                    {localDraft
                      ? "Draft for this folder"
                      : source.origin === "inherited"
                        ? `Inherited from ${
                            file.parent_folder
                              ? folderLeafName(file.parent_folder)
                              : "a parent folder"
                          }`
                        : source.origin === "local"
                          ? `This folder's own ${details.filename}`
                          : `No ${details.filename} found`}
                  </strong>
                </Tooltip>
                {source.status !== "ready" && source.status !== "missing" && !hasEditedDraft && (
                  <Badge tone="danger">{INSTRUCTION_STATUS_LABELS[source.status]}</Badge>
                )}
              </div>
              <p className="folder-instructions__banner-help">
                {reverting
                  ? `Saving removes the local file and uses ${source.relative_path}.`
                  : localDraft
                    ? file.has_file
                      ? "Changes apply after you save. Saving empty removes the local file."
                      : "This draft replaces the inherited instructions once saved."
                    : "The nearest file wins. Edits here start from a copy."}
              </p>
              {sourceError && (
                <p className="folder-instructions__problem" role="alert">
                  {source.message}
                </p>
              )}
              {locked && (
                <p className="folder-instructions__locked" role="status">
                  <Icon icon={iconLock} />
                  <span>
                    Locked while <strong>{jobTypeLabelFor(details.readBy)}</strong> runs
                  </span>
                </p>
              )}
            </div>
            {actions}
          </div>
        )}

        {empty ? (
          <EmptyState
            size="sm"
            variant="muted"
            className="folder-instructions__empty"
            icon={kind === "sysprompt" ? iconFileText : iconListChecks}
            title={`No ${details.label.toLowerCase()} yet`}
            description={
              kind === "sysprompt"
                ? "Create a prompt to guide Auto-caption, for example:"
                : "Create YAML rules or start from the template, for example:"
            }
          >
            <pre className="folder-instructions__example">
              <code>
                {kind === "sysprompt"
                  ? "# Caption instructions\n\nDescribe the main subject, visible details, and setting."
                  : "words:\n  min: 8\n  max: 120"}
              </code>
            </pre>
            {actions}
          </EmptyState>
        ) : kind === "sysprompt" ? (
          <MarkdownEditor {...editorProps} />
        ) : (
          <CodeMirrorEditor {...editorProps} language="yaml" />
        )}
      </>
    );
  };

  const currentFile = currentView.file;
  const currentSource = currentView.source;
  const hasOwnLocal = Boolean(currentFile?.has_file && !currentView.reverting);
  const parentName = currentFile?.parent_folder ? folderLeafName(currentFile.parent_folder) : null;
  const currentLocalDraft = drafts[doc] !== null && !currentView.reverting;
  const currentEditedDraft = currentLocalDraft && currentEdited;
  const currentDraftError = currentEditedDraft
    ? doc === "sysprompt"
      ? validateSyspromptDraft(currentView.text)
      : validateCaptionRulesDraft(currentView.text)
    : null;
  const currentSourceError =
    !currentEditedDraft &&
    currentSource &&
    currentSource.status !== "ready" &&
    currentSource.status !== "missing"
      ? currentSource.message
      : null;
  const currentError = errors[doc] ?? currentDraftError ?? currentSourceError;
  const isEmptyLocalDraft = currentLocalDraft && currentView.text.trim() === "";

  return (
    <div className="folder-instructions" role="region" aria-label="Folder instructions">
      <main className="folder-instructions__main">
        <div className="folder-instructions__top">
          <TabList
            tabs={tabs}
            label="Instruction files"
            className="folder-instructions__tabs"
            item={(kind) => ({
              label: DOCUMENTS[kind].label,
              mark: editedKinds.includes(kind) ? "unsaved" : undefined,
            })}
          />
          <span className="folder-instructions__grow" aria-hidden="true" />
          <IconButton
            icon={iconSearch}
            label="Find in this text"
            shortcut={SHORTCUTS.findInEditor}
            variant="ghost"
            disabled={currentView.text.length === 0}
            onClick={openFind}
          />
          {currentEdited && (
            <>
              <span className="folder-instructions__unsaved">Unsaved</span>
              <Button disabled={saving} onClick={() => setDraft(doc, null)}>
                Discard
              </Button>
            </>
          )}
          <Button
            variant="primary"
            busy={saving}
            disabled={!edited}
            onClick={() => void handleSave()}
          >
            {saving ? "Saving..." : "Save"}
          </Button>
        </div>

        {KINDS.map((kind) => (
          <div key={kind} {...tabs.panelProps(kind)} className="folder-instructions__body">
            {state.status === "loading" && (
              <p className="folder-instructions__loading" role="status">
                <Icon icon={iconLoader2} spin />
                Loading folder instructions...
              </p>
            )}
            {state.status === "error" && (
              <p className="folder-instructions__problem" role="alert">
                Could not load the folder instructions. {state.message}
                <Button size="sm" onClick={() => void retry()}>
                  Retry
                </Button>
              </p>
            )}
            {renderEditor(kind)}
          </div>
        ))}

        <div className="folder-instructions__foot">
          {state.status === "loading" ? (
            <span className="folder-instructions__foot-muted">
              Loading {currentDetails.filename}...
            </span>
          ) : state.status === "error" ? (
            <span className="folder-instructions__foot-warn">
              <Icon icon={iconTriangleAlert} />
              Could not load {currentDetails.filename}
            </span>
          ) : currentError ? (
            <span className="folder-instructions__foot-warn" role="alert">
              <Icon icon={iconTriangleAlert} />
              {currentError}
            </span>
          ) : currentView.reverting ? (
            <span className="folder-instructions__foot-muted">
              Saving uses inherited {currentDetails.filename}
            </span>
          ) : isEmptyLocalDraft ? (
            <span className="folder-instructions__foot-muted">
              {currentFile?.has_file
                ? `Saving removes local ${currentDetails.filename}`
                : `No ${currentDetails.filename} file yet`}
            </span>
          ) : currentLocalDraft && currentEdited && doc === "caption_rules" ? (
            <span className="folder-instructions__foot-muted">
              Unsaved changes · validated on save
            </span>
          ) : currentSource?.status === "missing" && drafts[doc] === null ? (
            <span className="folder-instructions__foot-muted">
              No {currentDetails.filename} file yet
            </span>
          ) : (
            <span className="folder-instructions__foot-ok">
              <Icon icon={iconCheck} />
              Valid {currentDetails.formatLabel}
            </span>
          )}
          <span className="folder-instructions__grow" aria-hidden="true" />
          <span className="folder-instructions__foot-meta">
            <code>{currentDetails.filename}</code>
            <span>·</span>
            {doc === "sysprompt" ? (
              <TokenEstimate text={currentView.text} />
            ) : (
              <span>{formatCount(lineCount(currentView.text))} lines</span>
            )}
          </span>
        </div>
      </main>

      <aside className="folder-instructions__side" aria-label="Instruction details">
        <section>
          <h3>Used by</h3>
          {currentDetails.usedBy.map((entry) => (
            <button
              key={entry.jobType}
              type="button"
              className="folder-instructions__job-link"
              onClick={() => onRequestJob(entry.jobType)}
            >
              <Icon icon={jobTypeIconFor(entry.jobType)} />
              <span>{jobTypeLabelFor(entry.jobType)}</span>
              <em>{entry.when}</em>
            </button>
          ))}
        </section>

        <section>
          <h3>Applies to</h3>
          <ul className="folder-instructions__chain">
            {parentName && (
              <li className={classNames(!hasOwnLocal && "folder-instructions__chain--source")}>
                <Icon icon={iconFolder} />
                <span>{parentName}</span>
                <em>{hasOwnLocal ? "overridden here" : "source"}</em>
              </li>
            )}
            <li className={classNames(hasOwnLocal && "folder-instructions__chain--source")}>
              <Icon icon={iconFolder} />
              <span>{folderLeafName(folderPath)}</span>
              <em>{hasOwnLocal ? "own file" : parentName ? "inherits" : "no file"}</em>
            </li>
            <li>
              <Icon icon={iconFolder} />
              <span>Subfolders</span>
              <em>inherit</em>
            </li>
          </ul>
        </section>

        {doc === "caption_rules" && (
          <section>
            <h3>Matches right now</h3>
            {ruleMatches.length > 0 ? (
              <div className="folder-instructions__matches">
                {ruleMatches.map((hit) => (
                  <div key={hit.label} className="folder-instructions__hit">
                    <span>{hit.label}</span>
                    <strong>
                      {formatCount(hit.count)} {hit.count === 1 ? "file" : "files"}
                    </strong>
                  </div>
                ))}
              </div>
            ) : (
              <p className="folder-instructions__side-empty">No rule terms yet.</p>
            )}
          </section>
        )}
      </aside>

      {discard.promptProps && <DiscardChangesDialog {...discard.promptProps} />}
    </div>
  );
}
