import { useId, useMemo, useState, type CSSProperties, type KeyboardEvent } from "react";
import { optionalThumbnailUrl } from "@/entities/asset/api/media";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { parseInput } from "@/entities/operation/comfyInputs";
import { ComfyPromptField } from "@/features/operations/ComfyPromptField";
import { CustomInputField } from "@/features/operations/CustomInputField";
import {
  defineOperation,
  type OperationFormProps,
  type OperationSampleProps,
} from "@/features/operations/defineOperation";
import { createBlankShowcaseItem } from "@/features/operations/forms/comfyShowcaseHelpers";
import { validateFilePrefix } from "@/features/operations/forms/editingHelpers";
import { describeLora, loraLabel, showcaseBody } from "@/features/operations/showcase";
import { ShowcaseSetMenu } from "@/features/operations/ShowcaseSetMenu";
import { ShowcaseSubjects } from "@/features/operations/ShowcaseSubjects";
import { MediaFilePicker } from "@/features/operations/MediaFilePicker";
import {
  LORA_STRENGTH_LIMIT,
  MAX_COMFY_GENERATE_PREFIX_LENGTH,
  MAX_SHOWCASE_ITEM_LORAS,
  MAX_SHOWCASE_ITEMS,
  MAX_SHOWCASE_LABEL_LENGTH,
  MAX_SHOWCASE_SUBJECT_LORAS,
} from "@/shared/constants";
import {
  iconArrowDown,
  iconArrowUp,
  iconChevronDown,
  iconCopy,
  iconImage,
  iconPlus,
  iconX,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import type { ComfyShowcaseItem, ComfyShowcaseJobSettings } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Field, TextInput } from "@/shared/ui/Field";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { NumberField } from "@/shared/ui/NumberField";
import { SearchSelect } from "@/shared/ui/SearchSelect";
import { Select } from "@/shared/ui/Select";

function showcaseItemTitle(item: ComfyShowcaseItem, index: number): string {
  if (item.label.trim()) return item.label.trim();
  const line = item.prompt_text.trim().split(/\r?\n/)[0] ?? "";
  if (line) return line.length > 42 ? `${line.slice(0, 41)}…` : line;
  return `Item ${index + 1}`;
}

function showcaseItemMeta(item: ComfyShowcaseItem): string {
  const parts = [
    `strength ${item.subject_strength}`,
    item.seed !== null && item.seed !== undefined ? `seed ${item.seed}` : "random seed",
    item.loras.filter((lora) => lora.enabled).length > 0
      ? `${item.loras.filter((lora) => lora.enabled).length} more LoRA`
      : null,
    item.source_path ? "start media" : null,
  ];
  return parts.filter(Boolean).join(" · ");
}

export function ComfyShowcaseForm({
  value,
  onChange,
  disabled,
  context,
}: OperationFormProps<"comfy_showcase">) {
  const subjectsLabelId = useId();
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const presets = context.comfyPresets;
  const loras = context.showcaseLoras;

  const loraPresets = useMemo(
    () => presets.filter((preset) => preset.accepts_loras !== false),
    [presets],
  );
  const selectedPreset = loraPresets.find((preset) => preset.name === value.preset) ?? null;

  const { items } = value;
  const enabledCount = items.filter((item) => item.enabled).length;
  const sheetColumns = Math.max(1, value.subject_loras.length);

  const updateItems = (next: ComfyShowcaseItem[]) => onChange({ items: next });
  const editItem = (index: number, patch: Partial<ComfyShowcaseItem>) => {
    updateItems(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };
  const moveItem = (index: number, delta: number) => {
    const to = index + delta;
    if (to < 0 || to >= items.length) return;
    const copy = [...items];
    [copy[index], copy[to]] = [copy[to], copy[index]];
    updateItems(copy);
    if (openIndex === index) setOpenIndex(to);
  };

  const presetOptions = loraPresets.map((preset) => ({
    value: preset.name,
    label: preset.name,
  }));
  if (value.preset && !presetOptions.some((option) => option.value === value.preset)) {
    presetOptions.unshift({ value: value.preset, label: value.preset });
  }

  const handleRowKeyDown = (event: KeyboardEvent<HTMLLIElement>, index: number) => {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    moveItem(index, event.key === "ArrowUp" ? -1 : 1);
  };

  return (
    <>
      <Field label="Preset">
        {(control) => (
          <Select
            id={control.id}
            value={value.preset}
            disabled={disabled || presetOptions.length === 0}
            className="job-form__select"
            onChange={(event) => onChange({ preset: event.currentTarget.value })}
          >
            {(presetOptions.length > 0
              ? presetOptions
              : [{ value: "", label: "No LoRA presets available" }]
            ).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <div className="field">
        <span id={subjectsLabelId} className="field__label">
          LoRA to showcase
        </span>
        <ShowcaseSubjects
          subjects={value.subject_loras}
          loras={loras}
          labelledById={subjectsLabelId}
          disabled={Boolean(disabled)}
          onChange={(subject_loras) => onChange({ subject_loras })}
        />
        <p className="field__hint">
          {value.subject_loras.length > 1
            ? "Every item renders once per LoRA, on the same seed."
            : "Add more to compare them on one sheet."}
        </p>
      </div>

      <div className="field">
        <div className="field__label-row">
          <span className="field__label">Items</span>
          <div className="job-form__label-tools">
            <ShowcaseSetMenu
              content={value.preset ? { preset: value.preset, items } : null}
              disabled={disabled}
              onLoad={(loaded) => {
                onChange({ preset: loaded.preset, items: loaded.items });
                setOpenIndex(null);
              }}
            />
            <Button
              size="xs"
              variant="text"
              icon={iconPlus}
              disabled={disabled || items.length >= MAX_SHOWCASE_ITEMS}
              onClick={() => {
                updateItems([...items, createBlankShowcaseItem()]);
                setOpenIndex(items.length);
              }}
            >
              Add
            </Button>
          </div>
        </div>

        <ol className="job-item-list">
          {items.map((item, index) => {
            const expanded = openIndex === index;
            const excludedLoras = [
              ...value.subject_loras,
              ...item.loras.map((extra) => extra.name),
            ];
            return (
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Alt+Arrow reorders
              <li
                key={index}
                className={classNames(
                  "job-item-list__row",
                  expanded && "job-item-list__row--open",
                  !item.enabled && "job-item-list__row--dim",
                )}
                onKeyDown={(event) => handleRowKeyDown(event, index)}
              >
                <div className="job-item-list__head">
                  <Checkbox
                    label={
                      <span className="job-item-list__check-label">Render item {index + 1}</span>
                    }
                    checked={item.enabled}
                    disabled={disabled}
                    onChange={(enabled) => editItem(index, { enabled })}
                  />
                  <button
                    type="button"
                    className="job-item-list__toggle"
                    aria-expanded={expanded}
                    onClick={() => setOpenIndex(expanded ? null : index)}
                  >
                    <span className="job-item-list__summary">
                      <b>{showcaseItemTitle(item, index)}</b>
                      <small>{showcaseItemMeta(item)}</small>
                    </span>
                    <Icon icon={iconChevronDown} className="job-item-list__chevron" />
                  </button>
                </div>

                {expanded && (
                  <div className="job-item-list__body">
                    {selectedPreset?.accepts_prompt !== false && (
                      <ComfyPromptField
                        value={item.prompt_text}
                        blocked={false}
                        disabled={Boolean(disabled)}
                        placeholder="Empty runs the saved prompt"
                        onChange={(prompt_text) => editItem(index, { prompt_text })}
                      />
                    )}

                    <div className="job-form__cols job-form__cols--three">
                      <Field label="Label">
                        {(control) => (
                          <TextInput
                            {...control}
                            maxLength={MAX_SHOWCASE_LABEL_LENGTH}
                            value={item.label}
                            disabled={disabled}
                            placeholder="From the prompt"
                            onChange={(event) => editItem(index, { label: event.target.value })}
                          />
                        )}
                      </Field>
                      <NumberField
                        above
                        label="Strength"
                        min={-LORA_STRENGTH_LIMIT}
                        max={LORA_STRENGTH_LIMIT}
                        step={0.05}
                        value={item.subject_strength}
                        disabled={disabled}
                        onChange={(subject_strength) =>
                          editItem(index, { subject_strength: subject_strength ?? 1 })
                        }
                      />
                      {selectedPreset?.accepts_generation_seed !== false && (
                        <Field label="Seed">
                          {(control) => (
                            <TextInput
                              {...control}
                              type="number"
                              inputMode="numeric"
                              value={
                                item.seed === null || item.seed === undefined
                                  ? ""
                                  : String(item.seed)
                              }
                              disabled={disabled}
                              placeholder="Random"
                              onChange={(event) => {
                                const raw = event.target.value.trim();
                                editItem(index, {
                                  seed: raw && /^\d+$/.test(raw) ? Number(raw) : null,
                                });
                              }}
                            />
                          )}
                        </Field>
                      )}
                    </div>

                    {selectedPreset && selectedPreset.inputs.length > 0 && (
                      <div className="job-form__cols">
                        {selectedPreset.inputs.map((input) => {
                          const current = item.inputs[input.name];
                          const text =
                            current === undefined
                              ? ""
                              : typeof current === "boolean"
                                ? current
                                  ? "on"
                                  : "off"
                                : String(current);
                          return (
                            <CustomInputField
                              key={input.name}
                              input={input}
                              text={text}
                              disabled={Boolean(disabled)}
                              onChange={(nextText) => {
                                const parsed = parseInput(input, nextText);
                                const nextInputs = { ...item.inputs };
                                if (parsed === null || parsed === undefined) {
                                  delete nextInputs[input.name];
                                } else {
                                  nextInputs[input.name] = parsed;
                                }
                                editItem(index, { inputs: nextInputs });
                              }}
                            />
                          );
                        })}
                      </div>
                    )}

                    {selectedPreset?.source_kind && (
                      <Field label={`Start ${selectedPreset.source_kind}, optional`}>
                        {() => (
                          <MediaFilePicker
                            kind={selectedPreset.source_kind!}
                            name={`start ${selectedPreset.source_kind}`}
                            value={item.source_path ?? null}
                            items={context.folderItems}
                            disabled={Boolean(disabled)}
                            onChange={(source_path) => editItem(index, { source_path })}
                          />
                        )}
                      </Field>
                    )}

                    <div className="field">
                      <div className="field__label-row">
                        <span className="field__label">More LoRAs</span>
                        <SearchSelect
                          label="Add a LoRA"
                          searchLabel="Search LoRAs"
                          options={loras.options}
                          selected={excludedLoras}
                          emptyText={loras.note ?? "No LoRAs found"}
                          triggerLabel="Add"
                          triggerIcon={iconPlus}
                          disabled={disabled || item.loras.length >= MAX_SHOWCASE_ITEM_LORAS}
                          onPick={(name) => {
                            if (!excludedLoras.includes(name)) {
                              editItem(index, {
                                loras: [...item.loras, { name, strength: 1, enabled: true }],
                              });
                            }
                          }}
                        />
                      </div>
                      {item.loras.length === 0 ? (
                        <p className="field__hint">Only the showcased LoRA runs for this item.</p>
                      ) : (
                        <div className="job-extra-loras">
                          {item.loras.map((extra, extraIndex) => (
                            <div
                              key={`${extra.name}-${extraIndex}`}
                              className="job-extra-loras__row"
                            >
                              <span className="job-extra-loras__name">
                                {describeLora(extra.name).stem}
                              </span>
                              <NumberField
                                name={`Strength of ${extra.name}`}
                                size="sm"
                                width={76}
                                min={-LORA_STRENGTH_LIMIT}
                                max={LORA_STRENGTH_LIMIT}
                                step={0.05}
                                value={extra.strength}
                                disabled={disabled}
                                onChange={(strength) =>
                                  editItem(index, {
                                    loras: item.loras.map((entry, idx) =>
                                      idx === extraIndex
                                        ? { ...entry, strength: strength ?? 1 }
                                        : entry,
                                    ),
                                  })
                                }
                              />
                              <IconButton
                                icon={iconX}
                                label={`Remove ${extra.name}`}
                                disabled={disabled}
                                onClick={() =>
                                  editItem(index, {
                                    loras: item.loras.filter((_, idx) => idx !== extraIndex),
                                  })
                                }
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="job-item-list__actions">
                      <Button
                        size="xs"
                        variant="text"
                        icon={iconArrowUp}
                        disabled={disabled || index === 0}
                        onClick={() => moveItem(index, -1)}
                      >
                        Up
                      </Button>
                      <Button
                        size="xs"
                        variant="text"
                        icon={iconArrowDown}
                        disabled={disabled || index === items.length - 1}
                        onClick={() => moveItem(index, 1)}
                      >
                        Down
                      </Button>
                      <Button
                        size="xs"
                        variant="text"
                        icon={iconCopy}
                        disabled={disabled || items.length >= MAX_SHOWCASE_ITEMS}
                        onClick={() => {
                          const copy = [...items];
                          copy.splice(index + 1, 0, {
                            ...item,
                            loras: item.loras.map((lora) => ({ ...lora })),
                            inputs: { ...item.inputs },
                          });
                          updateItems(copy);
                          setOpenIndex(index + 1);
                        }}
                      >
                        Duplicate
                      </Button>
                      <span className="job-item-list__spacer" />
                      <Button
                        size="xs"
                        variant="danger"
                        icon={iconX}
                        disabled={disabled}
                        onClick={() => {
                          const remaining = items.filter((_, i) => i !== index);
                          updateItems(
                            remaining.length > 0 ? remaining : [createBlankShowcaseItem()],
                          );
                          setOpenIndex(null);
                        }}
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>

      <Field label="File name prefix">
        {(control) => (
          <TextInput
            {...control}
            maxLength={MAX_COMFY_GENERATE_PREFIX_LENGTH}
            value={value.name_prefix}
            disabled={disabled}
            placeholder={value.preset || "Preset name"}
            onChange={(event) => onChange({ name_prefix: event.target.value })}
          />
        )}
      </Field>

      <Checkbox
        label="Save as caption"
        hint="Saves each item's prompt beside its files."
        checked={value.caption_from_prompt}
        disabled={disabled}
        onChange={(caption_from_prompt) => onChange({ caption_from_prompt })}
      />

      <Checkbox
        label="Make a showcase sheet"
        hint={`${formatCount(sheetColumns)} ${sheetColumns === 1 ? "column" : "columns"}, ${formatCount(enabledCount)} ${enabledCount === 1 ? "row" : "rows"}, with labels.`}
        checked={value.make_sheet}
        disabled={disabled}
        onChange={(make_sheet) => onChange({ make_sheet })}
      />
    </>
  );
}

export function ComfyShowcaseSample({ value }: OperationSampleProps<"comfy_showcase">) {
  const enabled = value.items.filter((item) => item.enabled);
  if (enabled.length === 0) return null;
  // Before a LoRA is chosen the sheet stands empty, with a column to show where it goes.
  const cols = value.subject_loras.length > 0 ? value.subject_loras.slice(0, 4) : ["LoRA"];
  const rows = enabled.slice(0, 6);
  return (
    <div className="job-showcase-grid" style={{ "--sheet-cols": cols.length } as CSSProperties}>
      <span />
      {cols.map((name) => (
        <b key={name} className="job-showcase-grid__col">
          {loraLabel(name, value.subject_loras)}
        </b>
      ))}
      {rows.map((item, rowIndex) => (
        <div key={rowIndex} className="job-showcase-grid__row">
          <span className="job-showcase-grid__row-label">{showcaseItemTitle(item, rowIndex)}</span>
          {cols.map((name) => (
            <span key={name} className="job-showcase-grid__cell">
              {item.source_path ? (
                <img src={optionalThumbnailUrl(item.source_path, 120)} alt="" />
              ) : (
                <Icon icon={iconImage} />
              )}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

const DEFAULT_COMFY_SHOWCASE = emptyAutomationSettings("").comfy_showcase;

function cloneShowcaseSettings(source: ComfyShowcaseJobSettings): ComfyShowcaseJobSettings {
  return {
    ...source,
    // The form never shows an empty list, so the first item has to be in the draft too.
    items:
      source.items.length > 0
        ? source.items.map((item) => ({
            ...item,
            loras: item.loras.map((lora) => ({ ...lora })),
            inputs: { ...item.inputs },
          }))
        : [createBlankShowcaseItem()],
    subject_loras: [...source.subject_loras],
  };
}

export const comfyShowcaseOperation = defineOperation({
  id: "comfy_showcase",
  description:
    "Renders several prompts with a LoRA you trained, or compares its saves on one sheet.",
  Form: ComfyShowcaseForm,
  Sample: ComfyShowcaseSample,

  toDraft(saved): ComfyShowcaseJobSettings {
    return cloneShowcaseSettings({ ...DEFAULT_COMFY_SHOWCASE, ...saved });
  },

  fromRun(settings): ComfyShowcaseJobSettings {
    return cloneShowcaseSettings({ ...DEFAULT_COMFY_SHOWCASE, ...settings });
  },

  problem(draft, context): string | null {
    if (context.comfyPresetMissing) return "Choose an available preset.";
    if (!draft.preset) return "Choose a preset.";
    if (draft.subject_loras.length === 0) return "Choose at least one LoRA.";
    const enabledCount = draft.items.filter((item) => item.enabled).length;
    if (enabledCount === 0) return "Turn on at least one item.";
    const total = enabledCount * draft.subject_loras.length;
    if (total > 200) return "At most 200 generations per showcase run.";
    if (draft.make_sheet && total > 64) return "A showcase sheet can hold at most 64 cells.";
    return validateFilePrefix(draft.name_prefix);
  },

  blocksPlan: (draft) =>
    draft.name_prefix.trim().length > MAX_COMFY_GENERATE_PREFIX_LENGTH ||
    draft.subject_loras.length > MAX_SHOWCASE_SUBJECT_LORAS ||
    draft.items.length > MAX_SHOWCASE_ITEMS,

  toSettings(draft, context): ComfyShowcaseJobSettings {
    return showcaseBody(draft, context.showcasePreset ?? null);
  },
});
