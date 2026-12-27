import { Button } from "@/shared/ui/Button";
import type { KeyboardEvent } from "react";
import { JOB_TYPE_FILTER_OPTIONS, toggleJobType } from "@/entities/preferences/jobFilters";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import { iconChevronsUpDown } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { JobType } from "@/shared/types";
import { Menu, MenuItem, MenuSeparator } from "@/shared/ui/Menu";

interface JobTypeFilterMenuProps {
  /** Empty means every type. */
  value: JobType[];
  onChange: (value: JobType[]) => void;
}

function summaryFor(value: readonly JobType[]): string {
  if (value.length === 0) return "All jobs";
  if (value.length > 1) return `${value.length} jobs`;
  return JOB_TYPE_FILTER_OPTIONS.find((option) => option.value === value[0])?.title ?? value[0];
}

/** Multi-select type filter; stays open on pick so several types can be toggled in a row. */
export function JobTypeFilterMenu({ value, onChange }: JobTypeFilterMenuProps) {
  const menu = usePopupMenu();
  const { open, close, rootRef, triggerProps } = menu;
  const summary = summaryFor(value);

  // Stopped here so Escape closes only the menu, not the drawer.
  const handleKeyDown = (event: KeyboardEvent) => {
    if (!open || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };

  return (
    /* oxlint-disable-next-line
       jsx-a11y/no-static-element-interactions
       -- catches Escape from the trigger and menu */
    <div ref={rootRef} className="activity-jobs__type" onKeyDown={handleKeyDown}>
      {/* Accent while a filter is in force, like the pressed "This folder" beside it. */}
      <Button
        size="sm"
        iconEnd={iconChevronsUpDown}
        className={classNames(
          "activity-jobs__type-trigger",
          value.length > 0 && "activity-jobs__filter--on",
        )}
        aria-label={`Kind of job: ${summary}`}
        {...triggerProps}
      >
        <span className="activity-jobs__type-trigger-label">{summary}</span>
      </Button>

      <Menu
        menu={menu}
        label="Kinds of job"
        placement="bottom-start"
        className="activity-jobs__type-panel"
      >
        <MenuItem
          kind="checkbox"
          checked={value.length === 0}
          label="All jobs"
          onSelect={() => onChange([])}
        />
        <MenuSeparator />
        {JOB_TYPE_FILTER_OPTIONS.map((option) => (
          <MenuItem
            key={option.value}
            kind="checkbox"
            checked={value.includes(option.value)}
            label={option.title}
            onSelect={() => onChange(toggleJobType(value, option.value))}
          />
        ))}
      </Menu>
    </div>
  );
}
