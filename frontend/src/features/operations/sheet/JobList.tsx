import { type KeyboardEvent, type Ref, useMemo } from "react";
import { JOB_GROUPS, jobTypeLabelFor } from "@/entities/operation/jobMeta";
import { OPERATIONS } from "@/features/operations/registry";
import { classNames } from "@/shared/lib/classNames";
import type { OperationId, OperationCatalogEntry } from "@/shared/types";
import { Icon } from "@/shared/ui/Icon";
import { SearchInput } from "@/shared/ui/SearchInput";

interface JobListProps {
  value?: OperationId | null;
  filter: string;
  onFilterChange: (value: string) => void;
  onPick: (jobType: OperationId) => void;
  /** Restricts the list (e.g. workflow editor omits generating-only jobs). */
  allowedTypes?: ReadonlySet<OperationId>;
  /** Server catalog entries keyed by operation id, when loaded. */
  catalogById?: Partial<Record<OperationId, OperationCatalogEntry>>;
  className?: string;
  /** The search field, for a dialog that opens on it. */
  searchRef?: Ref<HTMLInputElement>;
}

/** Searchable grouped job list shared by the Job sheet picker and Workflow step picker. */
export function JobList({
  value = null,
  filter,
  onFilterChange,
  onPick,
  allowedTypes,
  catalogById,
  className,
  searchRef,
}: JobListProps) {
  const needle = filter.trim().toLowerCase();

  const labelFor = (type: OperationId) => catalogById?.[type]?.label ?? jobTypeLabelFor(type);

  const groups = useMemo(() => {
    return JOB_GROUPS.map((group) => ({
      ...group,
      types: group.types.filter((type) => {
        if (allowedTypes && !allowedTypes.has(type)) return false;
        if (!needle) return true;
        const label = catalogById?.[type]?.label ?? jobTypeLabelFor(type);
        const haystack = `${label} ${OPERATIONS[type].description} ${group.label}`.toLowerCase();
        return haystack.includes(needle);
      }),
    })).filter((group) => group.types.length > 0);
  }, [allowedTypes, catalogById, needle]);

  const flatTypes = useMemo(() => groups.flatMap((group) => group.types), [groups]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (flatTypes.length === 0) return;
    event.preventDefault();
    const index = value ? flatTypes.indexOf(value) : -1;
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next = flatTypes[(index + step + flatTypes.length) % flatTypes.length];
    onPick(next);
  };

  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- arrow keys step through jobs
    <div className={classNames("job-list", className)} onKeyDown={handleKeyDown}>
      <div className="job-list__search">
        <SearchInput
          ref={searchRef}
          label="Find a job"
          placeholder="Find a job"
          value={filter}
          onChange={onFilterChange}
        />
      </div>
      <div className="job-list__scroll" role="listbox" aria-label="Jobs">
        {groups.map((group) => (
          <div key={group.id} className="job-list__group">
            <h4 className="job-list__group-title">{group.label}</h4>
            {group.types.map((type) => {
              const selected = value === type;
              const label = labelFor(type);
              return (
                <button
                  key={type}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={classNames("job-list__item", selected && "job-list__item--active")}
                  onClick={() => onPick(type)}
                >
                  <Icon icon={OPERATIONS[type].icon} className="job-list__icon" />
                  <span className="job-list__label">{label}</span>
                </button>
              );
            })}
          </div>
        ))}
        {flatTypes.length === 0 && (
          <p className="job-list__empty">No job matches &ldquo;{filter}&rdquo;.</p>
        )}
      </div>
    </div>
  );
}
