import { useRef } from "react";
import type { TabListState } from "@/shared/hooks/useTabList";
import { useSlidingIndicator } from "@/shared/hooks/useSlidingIndicator";
import type { AppIcon } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { Icon } from "@/shared/ui/Icon";

export interface TabItem {
  label: string;
  icon?: AppIcon;
  /** Count shown beside the label in tabular digits when truthy. */
  count?: number;
  /** What `count` is a part of, read "3 of 27"; also shows a count of zero. */
  total?: number;
  /** Attention tone for counts that ask for work (e.g. Review queue count). */
  countTone?: "attn";
  /** What the tab is about right now, such as a file; cut short when it is long. */
  detail?: string;
  /** A dot after the label, also read out: "unsaved" edits, or edits already "changed". */
  mark?: "unsaved" | "changed";
  /** Disables this individual tab without disabling the whole list. */
  disabled?: boolean;
}

interface TabListProps<T extends string> {
  /** From `useTabList`: its ids are the tabs, in order; the caller spreads `panelProps`. */
  tabs: TabListState<T>;
  /** How each of those ids reads as a tab. */
  item: (id: T) => TabItem;
  /** The tab list's accessible name. */
  label: string;
  disabled?: boolean;
  /** Layout only: padding and the rule under the row belong to the surface. */
  className?: string;
}

function findSelectedTab(root: HTMLElement) {
  return root.querySelector<HTMLElement>(':scope > [aria-selected="true"]');
}

/** Underlined tabs: the selected one's bar sits on the row's bottom rule, sliding between them. */
export function TabList<T extends string>({
  tabs,
  item,
  label,
  disabled = false,
  className,
}: TabListProps<T>) {
  const rootRef = useRef<HTMLDivElement>(null);
  useSlidingIndicator(rootRef, findSelectedTab, tabs.active);

  return (
    <div
      {...tabs.tabListProps}
      ref={rootRef}
      aria-label={label}
      className={classNames("tab-list", className)}
    >
      <span className="tab-list__bar" aria-hidden="true" />
      {tabs.ids.map((id) => {
        const {
          label: name,
          icon,
          count,
          total,
          countTone,
          detail,
          mark,
          disabled: itemDisabled,
        } = item(id);
        return (
          <button
            key={id}
            {...tabs.tabProps(id)}
            className="tab-list__tab"
            aria-label={mark ? `${name}, ${mark}` : undefined}
            disabled={disabled || itemDisabled}
          >
            {icon && <Icon icon={icon} className="tab-list__icon" />}
            {name}
            {count !== undefined && (count > 0 || total !== undefined) && (
              <>
                {" "}
                <span
                  className={classNames(
                    "tab-list__count",
                    count > 0 && countTone && `tab-list__count--${countTone}`,
                  )}
                >
                  {total === undefined ? (
                    formatCount(count)
                  ) : (
                    <>
                      <span
                        className="tab-list__part"
                        style={{ minWidth: `${formatCount(total).length}ch` }}
                      >
                        {formatCount(count)}
                      </span>
                      <span className="tab-list__total"> of {formatCount(total)}</span>
                    </>
                  )}
                </span>
              </>
            )}
            {detail && (
              <>
                {" "}
                <span className="tab-list__detail">{detail}</span>
              </>
            )}
            {mark && (
              <span
                className={classNames("tab-list__dot", `tab-list__dot--${mark}`)}
                aria-hidden="true"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
