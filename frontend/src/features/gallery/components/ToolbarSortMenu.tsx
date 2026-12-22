import { Button } from "@/shared/ui/Button";
import { DEFAULT_SORT, sortOptionLabel, type SortOption } from "@/features/gallery/lib/query";
import {
  SORT_FIELDS,
  sortDirectionIcon,
  sortFieldOf,
  sortShortLabel,
} from "@/features/gallery/lib/sortMenu";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import { iconChevronsUpDown } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Menu, MenuGroup, MenuItem } from "@/shared/ui/Menu";
import { Tooltip } from "@/shared/ui/Tooltip";

interface ToolbarSortMenuProps {
  value: SortOption;
  /** The view's own default, which the trigger does not mark as a chosen order. */
  defaultValue?: SortOption;
  onChange: (value: SortOption) => void;
}

/** Shows the active sort order; shrinks to its icon when the toolbar narrows. */
export function ToolbarSortMenu({
  value,
  defaultValue = DEFAULT_SORT,
  onChange,
}: ToolbarSortMenuProps) {
  const menu = usePopupMenu();
  const { rootRef, triggerProps } = menu;
  const current = sortFieldOf(value);

  return (
    <div ref={rootRef} className="toolbar__sort-menu">
      <Tooltip content={`Sorted by ${sortOptionLabel(value)}`}>
        <Button
          icon={sortDirectionIcon(value)}
          iconEnd={iconChevronsUpDown}
          className={classNames(
            "toolbar__sort-menu-trigger toolbar__lean",
            value !== defaultValue && "toolbar__sort-menu-trigger--sorted",
          )}
          aria-label="Sort media"
          {...triggerProps}
        >
          <span className="toolbar__word">{sortShortLabel(value)}</span>
        </Button>
      </Tooltip>

      {/* Stays open so picking a field and then its direction takes two clicks. */}
      <Menu menu={menu} label="Sort" placement="bottom-end">
        <MenuGroup label="Sort by">
          {SORT_FIELDS.map((field) => (
            <MenuItem
              key={field.label}
              kind="radio"
              icon={field.icon}
              label={field.label}
              checked={field === current}
              onSelect={() => {
                if (field !== current) onChange(field.orders[0].value);
              }}
            />
          ))}
        </MenuGroup>
        <MenuGroup label="Order">
          {current.orders.map((order) => (
            <MenuItem
              key={order.value}
              kind="radio"
              icon={sortDirectionIcon(order.value)}
              label={order.label}
              checked={order.value === value}
              onSelect={() => onChange(order.value)}
            />
          ))}
        </MenuGroup>
      </Menu>
    </div>
  );
}
