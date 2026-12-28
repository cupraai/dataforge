import { useState, type CSSProperties } from "react";
import { LOADABLE_KINDS } from "@/entities/asset/model/loadableKind";
import { notice } from "@/entities/project/editorNotice";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import { iconPlus, iconX } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { StudioReference } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useStudio, useStudioView } from "@/workspaces/studio/hooks/studioContext";
import { useDragHandle, useDropTarget } from "@/workspaces/studio/hooks/useDragAndDrop";
import {
  closeGap,
  emptySlot,
  isNumbered,
  plugIn,
  type FilledSlot,
  type Slot,
  type SlotGroup,
  type SlotRow,
} from "@/workspaces/studio/lib/slots";
import { editPrompt, type Prompt } from "@/workspaces/studio/lib/story";
import { ReferencePicture } from "./ReferencePicture";
import { StudioPopover } from "./StudioPopover";

/** The slot picker is as wide with a few slots as with this many. */
const LEAST_COLUMNS = 6;

interface PromptSlotsProps {
  prompt: Prompt;
  groups: readonly SlotGroup[];
  rows: readonly SlotRow[];
}

/** What is plugged into a prompt, by the kinds its workflow takes. */
export function PromptSlots({ prompt, groups, rows }: PromptSlotsProps) {
  if (groups.length === 0) return null;
  return (
    <div className="studio-slots">
      {groups.map((group, index) => (
        <GroupSlots key={group.slots[0].key} prompt={prompt} group={group} row={rows[index]} />
      ))}
    </div>
  );
}

interface GroupSlotsProps {
  prompt: Prompt;
  group: SlotGroup;
  row: SlotRow;
}

/** One kind: the slots up to the last one filled, and the next. Each opens the same picker. */
function GroupSlots({ prompt, group, row }: GroupSlotsProps) {
  const { editor, references, say } = useStudio();
  const [open, setOpen] = useState<number | null>(null);
  const popup = usePopupMenu({
    open: open !== null,
    onOpenChange: (next) => {
      if (!next) setOpen(null);
    },
  });
  const fits = useStudioView(
    ({ dragged }) =>
      dragged?.kind === "reference" &&
      references.some(({ id, kind }) => id === dragged.id && kind === group.kind),
  );
  const { slots } = group;
  const numbered = isNumbered(group);
  const own = slots.map((_slot, index) => (row[index]?.own ? row[index].reference : null));
  const ownEnd = own.reduce((end, reference, index) => (reference ? index + 1 : end), 0);
  const next = ownEnd < slots.length && (numbered || row.length === 0) ? ownEnd : null;

  const edit = (change: (prompt: Prompt) => Prompt) => editor.edit(editPrompt(prompt.id, change));
  const place = (index: number, reference: StudioReference) => {
    const before = own[index];
    edit((current) => plugIn(current, group, index, reference.id));
    if (before && before !== reference && !own.includes(reference)) {
      say(notice.done(`${reference.name} replaces ${before.name} as ${slots[index].label}.`));
    }
  };
  const dropOn = (index: number, referenceId: string) => {
    const reference = references.find(({ id }) => id === referenceId);
    if (reference?.kind === group.kind && reference !== own[index]) place(index, reference);
  };
  const pick = (index: number, reference: StudioReference) => {
    if (own[index] === reference) {
      edit((current) => emptySlot(current, group, index));
      return;
    }
    place(index, reference);
    if (!numbered) {
      setOpen(null);
      return;
    }
    // On to the next free slot, so several can be picked in a row.
    if (own[index]) return;
    const free = own.findIndex((entry, at) => at > index && !entry && entry !== reference);
    if (free >= 0) setOpen(free);
  };
  const toggle = (index: number) => setOpen(open === index ? null : index);

  return (
    <div
      ref={popup.rootRef}
      className={classNames("studio-slots__group", fits && "studio-slots__group--fits")}
      role="group"
      aria-label={group.name}
    >
      {row.map((filled, index) => {
        const slot = slots[index];
        if (!filled) {
          return (
            <EmptySlot
              key={slot.key}
              slot={slot}
              open={open === index}
              fits={fits}
              onOpen={() => toggle(index)}
              onDrop={(id) => dropOn(index, id)}
              onClose={() => edit((current) => closeGap(current, group, index))}
            />
          );
        }
        return (
          <PluggedReference
            key={filled.reference.id}
            filled={filled}
            slot={slot}
            open={open === index}
            fits={fits}
            onOpen={() => toggle(index)}
            onDrop={(id) => dropOn(index, id)}
            onUnplug={() => edit((current) => emptySlot(current, group, index))}
          />
        );
      })}
      {next !== null && (
        <NextSlot
          name={group.name}
          label={numbered ? `Add ${LOADABLE_KINDS[group.kind].many}` : `Choose ${group.name}`}
          open={open === next}
          fits={fits}
          onOpen={() => toggle(next)}
          onDrop={(id) => dropOn(next, id)}
        />
      )}
      <StudioPopover popup={popup} label={group.name} className="studio-popover--slots">
        <SlotPicker
          group={group}
          row={row}
          own={own}
          ownEnd={ownEnd}
          at={open ?? 0}
          onSlot={setOpen}
          onDrop={dropOn}
          onPick={pick}
          onEmpty={(index) => edit((current) => emptySlot(current, group, index))}
          onCloseGap={(index) => edit((current) => closeGap(current, group, index))}
        />
      </StudioPopover>
    </div>
  );
}

/** Takes references of the kind the slot is for. */
function useSlotDrop(fits: boolean, onDrop: (referenceId: string) => void) {
  return useDropTarget({
    placeFor: () => (fits ? "into" : null),
    onDrop: ({ id }) => onDrop(id),
  });
}

interface SlotButtonProps {
  open: boolean;
  fits: boolean;
  onOpen: () => void;
  onDrop: (referenceId: string) => void;
}

function EmptySlot({
  slot,
  open,
  fits,
  onOpen,
  onDrop,
  onClose,
}: SlotButtonProps & { slot: Slot; onClose: () => void }) {
  const drop = useSlotDrop(fits, onDrop);
  return (
    <div
      className={classNames(
        "studio-gap",
        open && "studio-gap--open",
        drop.place && "studio-gap--over",
      )}
      {...drop.dropProps}
    >
      <Tooltip content={`${slot.label} is left empty`}>
        <button
          type="button"
          className="studio-gap__slot"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`${slot.label}, empty`}
          onClick={onOpen}
        >
          <span className="studio-number">{slot.number}</span>
        </button>
      </Tooltip>
      <IconButton
        icon={iconX}
        label={`Close the gap at ${slot.label}`}
        tooltip="Close the gap"
        size="2xs"
        variant="ghost"
        className="studio-plug__clear"
        onClick={onClose}
      />
    </div>
  );
}

function PluggedReference({
  filled: { reference, own },
  slot,
  open,
  fits,
  onOpen,
  onDrop,
  onUnplug,
}: SlotButtonProps & { filled: FilledSlot; slot: Slot; onUnplug: () => void }) {
  const drag = useDragHandle({ kind: "reference", id: reference.id });
  const drop = useSlotDrop(fits && own, onDrop);
  const picture = (
    <>
      <ReferencePicture reference={reference} />
      {slot.number !== null && <span className="studio-number">{slot.number}</span>}
    </>
  );
  if (!own) {
    return (
      <Tooltip content={`${reference.name}, in every prompt as ${slot.label}`}>
        <span
          className="studio-plug studio-plug--shared"
          role="img"
          aria-label={`${slot.label}: ${reference.name}, in every prompt`}
        >
          {picture}
        </span>
      </Tooltip>
    );
  }
  return (
    <div
      className={classNames(
        "studio-plug",
        open && "studio-plug--open",
        drop.place && "studio-plug--over",
      )}
      {...drop.dropProps}
    >
      <Tooltip content={`${slot.label}: ${reference.name}`}>
        <button
          type="button"
          className="studio-plug__main"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`${slot.label}: ${reference.name}`}
          onClick={onOpen}
          {...drag}
        >
          {picture}
          <b>
            {slot.number === null && <small>{slot.label}</small>}
            {reference.name}
          </b>
        </button>
      </Tooltip>
      <IconButton
        icon={iconX}
        label={`Unplug ${reference.name}`}
        tooltip={false}
        size="2xs"
        variant="ghost"
        className="studio-plug__clear"
        onClick={onUnplug}
      />
    </div>
  );
}

function NextSlot({
  name,
  label,
  open,
  fits,
  onOpen,
  onDrop,
}: SlotButtonProps & { name: string; label: string }) {
  const drop = useSlotDrop(fits, onDrop);
  return (
    <button
      type="button"
      className={classNames(
        "studio-next-slot",
        open && "studio-next-slot--open",
        drop.place && "studio-next-slot--over",
      )}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={label}
      onClick={onOpen}
      {...drop.dropProps}
    >
      <Icon icon={iconPlus} />
      {name}
    </button>
  );
}

interface SlotPickerProps {
  group: SlotGroup;
  row: SlotRow;
  own: readonly (StudioReference | null)[];
  /** Behind it no slot was ever filled, so there is no gap to close. */
  ownEnd: number;
  at: number;
  onSlot: (index: number) => void;
  onDrop: (index: number, referenceId: string) => void;
  onPick: (index: number, reference: StudioReference) => void;
  onEmpty: (index: number) => void;
  onCloseGap: (index: number) => void;
}

/** Every slot of a kind, and the project's references to put into the chosen one. */
function SlotPicker({
  group,
  row,
  own,
  ownEnd,
  at,
  onSlot,
  onDrop,
  onPick,
  onEmpty,
  onCloseGap,
}: SlotPickerProps) {
  const { references } = useStudio();
  const { slots, kind } = group;
  const numbered = isNumbered(group);
  const { many } = LOADABLE_KINDS[kind];
  const choices = references.filter((reference) => reference.kind === kind);
  const chosen = own[at];
  const isGap = at < ownEnd && !chosen;
  return (
    <>
      <div className="studio-popover__head">
        <h4>{group.name}</h4>
        {numbered && (
          <span>
            {row.filter(Boolean).length} of {slots.length}
          </span>
        )}
      </div>
      {numbered && (
        <div
          className="studio-popover__slots"
          role="group"
          aria-label="Slots"
          style={{ "--slots": Math.max(LEAST_COLUMNS, slots.length) } as CSSProperties}
        >
          {slots.map((slot, index) => (
            <PickerSlot
              key={slot.key}
              slot={slot}
              filled={row[index] ?? null}
              chosen={index === at}
              onChoose={() => onSlot(index)}
              onDrop={(id) => onDrop(index, id)}
            />
          ))}
        </div>
      )}
      {choices.length === 0 ? (
        <p className="field__hint">The project has no {many} yet. Add some at the top.</p>
      ) : (
        <div className="studio-choices">
          {choices.map((reference) => {
            const stands = row.findIndex((filled) => filled?.reference === reference);
            const shared = stands >= 0 && !row[stands]?.own;
            return (
              <button
                key={reference.id}
                type="button"
                className={classNames(
                  "studio-choices__choice",
                  chosen === reference && "studio-choices__choice--on",
                )}
                aria-pressed={chosen === reference}
                disabled={shared}
                onClick={() => onPick(at, reference)}
              >
                <ReferencePicture reference={reference} time />
                {numbered && stands >= 0 && (
                  <span className="studio-number">{slots[stands].number}</span>
                )}
                <b>{reference.name}</b>
                {shared && <small>In every prompt</small>}
              </button>
            );
          })}
        </div>
      )}
      {numbered && (
        <div className="studio-popover__slot">
          <span>
            <b>{slots[at].label}</b> {chosen ? chosen.name : isGap ? "left empty" : "free"}
          </span>
          {isGap ? (
            <Button size="xs" onClick={() => onCloseGap(at)}>
              Close the gap
            </Button>
          ) : (
            <Button size="xs" disabled={!chosen} onClick={() => onEmpty(at)}>
              Empty this slot
            </Button>
          )}
        </div>
      )}
    </>
  );
}

function PickerSlot({
  slot,
  filled,
  chosen,
  onChoose,
  onDrop,
}: {
  slot: Slot;
  filled: FilledSlot | null;
  chosen: boolean;
  onChoose: () => void;
  onDrop: (referenceId: string) => void;
}) {
  const drop = useSlotDrop(true, onDrop);
  const drag = useDragHandle({ kind: "reference", id: filled?.reference.id ?? "" });
  return (
    <button
      type="button"
      className={classNames(
        "studio-slot",
        filled && !filled.own && "studio-slot--shared",
        drop.place && "studio-slot--over",
      )}
      aria-pressed={chosen}
      aria-label={`${slot.label}: ${filled ? filled.reference.name : "empty"}`}
      onClick={onChoose}
      {...drop.dropProps}
      {...(filled?.own ? drag : {})}
    >
      {filled && <ReferencePicture reference={filled.reference} />}
      <span className="studio-number">{slot.number}</span>
    </button>
  );
}
