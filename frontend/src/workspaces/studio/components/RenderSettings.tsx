import type { ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { useCallback, useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import { LOADABLE_KINDS } from "@/entities/asset/model/loadableKind";
import { CodeMirrorEditor } from "@/entities/caption/editor/CodeMirrorEditor";
import { useCodeEditorTip } from "@/entities/caption/editor/useCodeEditorTip";
import { useEditorOptions } from "@/entities/preferences/editorPreferences";
import {
  MAX_STUDIO_FILE_NAME_LENGTH,
  MAX_STUDIO_TAKES_PER_RENDER,
  MAX_STUDIO_TEXT_LENGTH,
  STUDIO_FILE_NAME_FIELDS,
} from "@/shared/constants";
import type { StudioMentions, StudioOutput } from "@/shared/types";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Field, TextInput } from "@/shared/ui/Field";
import { NumberField } from "@/shared/ui/NumberField";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { Switch } from "@/shared/ui/Switch";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import type { OpenWorkflow } from "@/workspaces/studio/lib/openWorkflow";
import type { EditOptions } from "@/workspaces/studio/hooks/useStoryEdits";
import { STORY_FIELD } from "@/workspaces/studio/hooks/useStudioKeys";
import { changeEnd } from "@/workspaces/studio/lib/mentions";
import {
  EMPTY_STUDIO_META,
  leaveStudioKeysToHost,
  maxTextLength,
  studioPromptExtension,
} from "@/workspaces/studio/lib/promptEditor";
import { setMentions, setPerPrompt, setShared } from "@/workspaces/studio/lib/settings";
import type { SlotGroup } from "@/workspaces/studio/lib/slots";
import { SettingField } from "./SettingField";
import { WorkflowList } from "./WorkflowList";

interface RenderSettingsProps {
  /** The workflow whose settings are shown; the text and the output are the same for all. */
  open: OpenWorkflow;
  /** How many prompts each workflow renders, by its id. */
  counts: ReadonlyMap<string, number>;
  onShow: (workflowId: string) => void;
  sharedText: string;
  output: StudioOutput;
  /** Where the next take goes; unset until there is a prompt. */
  nextFile: string | undefined;
  /** The presets were read, so a workflow without one has lost it. */
  presetsRead: boolean;
  /** Shows the workflow of the settings as a map. */
  onMap: () => void;
}

/** What every prompt shares. A setting can get a field on each prompt instead. */
export function RenderSettings({
  open,
  counts,
  onShow,
  sharedText,
  output,
  nextFile,
  presetsRead,
  onMap,
}: RenderSettingsProps) {
  const { editor } = useStudio();
  const { workflow, settings, groups } = open;
  return (
    <div className="studio-settings" data-scroll-lock-allow>
      <WorkflowList
        shown={open}
        counts={counts}
        presetsRead={presetsRead}
        onShow={onShow}
        onMap={onMap}
      />
      {settings.length > 0 && (
        <section className="studio-settings__section">
          <div className="studio-settings__head">
            <h3>Settings</h3>
            <Tooltip content="Ticked settings get a field on every prompt. Left empty there, the value here is used.">
              <span className="studio-settings__per-prompt">Per prompt</span>
            </Tooltip>
          </div>
          <div className="studio-settings__rows">
            {settings.map((setting) => (
              <div key={setting.name} className="studio-settings__row">
                <span className="studio-settings__name" aria-hidden="true">
                  {setting.name}
                </span>
                <SettingField
                  setting={setting}
                  value={workflow.inputs[setting.name]}
                  fallback={setting.fallback}
                  onChange={(value, final) =>
                    editor.edit(setShared(workflow.id, setting.name, value), { final })
                  }
                />
                <Checkbox
                  label={
                    <span className="studio-settings__hidden">
                      Set {setting.name} on each prompt
                    </span>
                  }
                  checked={workflow.per_prompt.includes(setting.name)}
                  onChange={(on) => editor.edit(setPerPrompt(workflow.id, setting.name, on))}
                />
              </div>
            ))}
          </div>
        </section>
      )}
      <section className="studio-settings__section">
        <div className="studio-settings__head">
          <h3>References</h3>
        </div>
        <p className="studio-settings__hint">{takes(groups)}</p>
        <MentionChoice open={open} />
      </section>
      <Field
        label="Added to every prompt"
        hint="Sent after each prompt, such as a style or a quality note"
      >
        {(control) => (
          <SharedPromptEditor
            id={control.id}
            ariaDescribedBy={control["aria-describedby"]}
            value={sharedText}
            onChange={(shared_text) =>
              editor.edit((story) => ({ ...story, shared_text }), { typing: "shared text" })
            }
          />
        )}
      </Field>
      <OutputChoices output={output} nextFile={nextFile} />
    </div>
  );
}

/** Shared text appended to every prompt, backed by CodeMirror without gutters or folding. */
function SharedPromptEditor({
  id,
  ariaDescribedBy,
  value,
  onChange,
}: {
  id: string;
  ariaDescribedBy?: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const { captionSpellcheck, captionSpellcheckLanguage } = useEditorOptions();
  const editorRef = useRef<ReactCodeMirrorRef | null>(null);
  const syncingRef = useRef(false);
  const shownRef = useRef(value);
  const tip = useCodeEditorTip();

  const extensions = useMemo(
    () => [
      leaveStudioKeysToHost,
      maxTextLength(MAX_STUDIO_TEXT_LENGTH),
      studioPromptExtension(EMPTY_STUDIO_META, null),
    ],
    [],
  );

  useLayoutEffect(() => {
    const before = shownRef.current;
    shownRef.current = value;
    const view = editorRef.current?.view;
    if (!view) return;
    const currentDoc = view.state.doc.toString();
    if (currentDoc === value) return;
    const target = view.hasFocus ? changeEnd(before, value) : null;
    syncingRef.current = true;
    view.dispatch({
      changes: { from: 0, to: currentDoc.length, insert: value },
      ...(target !== null
        ? { selection: { anchor: Math.min(target, value.length) }, scrollIntoView: true }
        : {}),
    });
    syncingRef.current = false;
  }, [value]);

  const handleChange = useCallback(
    (rawText: string) => {
      if (syncingRef.current) return;
      onChange(
        rawText.length > MAX_STUDIO_TEXT_LENGTH
          ? rawText.slice(0, MAX_STUDIO_TEXT_LENGTH)
          : rawText,
      );
    },
    [onChange],
  );

  return (
    <div
      className="studio-text studio-text--shared"
      style={{ "--rows": 4 } as CSSProperties}
      {...tip.handlers}
    >
      <CodeMirrorEditor
        ref={editorRef}
        id={id}
        language="plaintext"
        className="code-editor--caption code-editor--prose studio-text__editor"
        aria-label="Added to every prompt"
        aria-describedby={ariaDescribedBy}
        value={value}
        lineNumbers={false}
        folding={false}
        history={false}
        indentWithTab={false}
        spellcheck={captionSpellcheck}
        spellcheckLanguage={captionSpellcheckLanguage}
        contentAttributes={STORY_FIELD}
        extensions={extensions}
        onChange={handleChange}
      />
      {tip.bubble}
    </div>
  );
}

/** How a reference's name in a prompt reaches the model. */
function MentionChoice({ open }: { open: OpenWorkflow }) {
  const { editor, references } = useStudio();
  const { workflow, preset } = open;
  const tag = preset?.references.find((entry) => entry.tag)?.tag;
  const name = references[0]?.name ?? "Name";
  if (!tag) {
    return (
      <p className="studio-settings__hint">
        A prompt sends @{name} as its description the first time, then as its name.
      </p>
    );
  }
  return (
    <div className="studio-settings__mentions">
      <span aria-hidden="true">Send @{name} as</span>
      <SegmentedControl<StudioMentions>
        label={`Send @${name} as`}
        size="sm"
        value={workflow.mentions}
        options={[
          { value: "tag", label: "Tag", hint: `Such as <${tag} 1>, which this model knows it by` },
          {
            value: "description",
            label: "Description",
            hint: "Its description the first time, its name after that",
          },
        ]}
        onChange={(mentions) => editor.edit(setMentions(workflow.id, mentions))}
      />
    </div>
  );
}

const FILE_NAME_HINT = `Can use ${STUDIO_FILE_NAME_FIELDS.map((field) => `{${field}}`).join(", ")}`;

/** What a render writes, and where. */
function OutputChoices({ output, nextFile }: { output: StudioOutput; nextFile?: string }) {
  const { editor } = useStudio();
  const set = (patch: Partial<StudioOutput>, options?: EditOptions) =>
    editor.edit((story) => ({ ...story, output: { ...story.output, ...patch } }), options);
  return (
    <section className="studio-settings__section">
      <div className="studio-settings__head">
        <h3>Output</h3>
      </div>
      <div className="studio-settings__output">
        <span aria-hidden="true">Takes per render</span>
        <NumberField
          size="sm"
          name="Takes per render"
          value={output.takes}
          min={1}
          max={MAX_STUDIO_TAKES_PER_RENDER}
          step={1}
          onChange={(takesPerRender, final) => set({ takes: takesPerRender ?? 1 }, { final })}
        />
      </div>
      <Field label="File names" hint={FILE_NAME_HINT}>
        {(control) => (
          <TextInput
            {...control}
            {...STORY_FIELD}
            size="sm"
            maxLength={MAX_STUDIO_FILE_NAME_LENGTH}
            spellCheck={false}
            value={output.file_name}
            onChange={(event) => set({ file_name: event.target.value }, { typing: "file names" })}
          />
        )}
      </Field>
      <Switch
        label="Save the prompt as caption"
        checked={output.caption}
        onChange={(caption) => set({ caption })}
      />
      {nextFile && (
        <Tooltip content={nextFile} whenTruncated>
          <p className="studio-settings__file">Next: {nextFile}</p>
        </Tooltip>
      )}
    </section>
  );
}

const inWords = new Intl.ListFormat("en", { type: "conjunction" });

/** Names what a workflow takes: "Takes up to 9 images, 3 videos, and a First frame." */
function takes(groups: readonly SlotGroup[]): string {
  if (groups.length === 0) return "This workflow takes no references.";
  const numbered: string[] = [];
  const roles: string[] = [];
  for (const { name, kind, slots } of groups) {
    const { one, many } = LOADABLE_KINDS[kind];
    if (slots[0].number === null) roles.push(name);
    else numbered.push(`${slots.length} ${slots.length === 1 ? one : many}`);
  }
  const list = inWords.format([...numbered, ...roles]);
  return numbered.length > 0 ? `Takes up to ${list}.` : `Takes ${list}, if you like.`;
}
