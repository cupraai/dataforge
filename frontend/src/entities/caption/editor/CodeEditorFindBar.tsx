import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  SearchQuery,
  setSearchQuery,
} from "@codemirror/search";
import type { EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  iconAsterisk,
  iconCaseSensitive,
  iconChevronDown,
  iconChevronUp,
  iconSearch,
  iconWholeWord,
  iconX,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { Button } from "@/shared/ui/Button";
import { TextInput } from "@/shared/ui/Field";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";

type QueryOption = "caseSensitive" | "wholeWord" | "regexp";

const OPTIONS = [
  { option: "caseSensitive", icon: iconCaseSensitive, label: "Match case" },
  { option: "wholeWord", icon: iconWholeWord, label: "Whole word" },
  { option: "regexp", icon: iconAsterisk, label: "Regular expression" },
] as const satisfies { option: QueryOption; icon: typeof iconSearch; label: string }[];

interface Match {
  from: number;
  to: number;
}

function matchesOf(state: EditorState, query: SearchQuery): Match[] {
  if (!query.search || !query.valid) return [];
  const found: Match[] = [];
  const cursor = query.getCursor(state);
  for (let next = cursor.next(); !next.done; next = cursor.next()) {
    if (next.value.to > next.value.from) found.push(next.value);
  }
  return found;
}

function select(view: EditorView, match: Match | undefined) {
  if (!match) return;
  view.dispatch({
    selection: { anchor: match.from, head: match.to },
    effects: EditorView.scrollIntoView(match.from, { y: "nearest", yMargin: 40 }),
    userEvent: "select.search",
  });
}

interface CodeEditorFindBarProps {
  view: EditorView;
  /** The view's state now; a new one is what makes the bar count again. */
  state: EditorState;
  editable: boolean;
}

/** Find and replace below the text: the same bar in every code editor, opened with Ctrl+F. */
export function CodeEditorFindBar({ view, state, editable }: CodeEditorFindBarProps) {
  const fieldRef = useRef<HTMLInputElement>(null);
  // Where the search starts from: the cursor as the bar opened, then the last match looked at.
  const originRef = useRef(state.selection.main.from);
  const [replaced, setReplaced] = useState<number | null>(null);
  const query = getSearchQuery(state);
  const { doc } = state;
  // The state is new for every selection; only the text and the query change what matches.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  const matches = useMemo(() => matchesOf(state, query), [doc, query]);
  const { from, to } = state.selection.main;
  const current = matches.findIndex((match) => match.from === from && match.to === to);

  useEffect(() => {
    fieldRef.current?.focus({ preventScroll: true });
    fieldRef.current?.select();
  }, []);

  const search = (change: Partial<Record<QueryOption, boolean>> & { search?: string }) => {
    const { caseSensitive, wholeWord, regexp, replace } = query;
    const next = new SearchQuery({
      ...{ search: query.search, caseSensitive, wholeWord, regexp, replace },
      ...change,
      literal: true,
    });
    setReplaced(null);
    view.dispatch({ effects: setSearchQuery.of(next) });
    const found = matchesOf(view.state, next);
    select(view, found.find((match) => match.from >= originRef.current) ?? found[0]);
  };

  const step = (move: typeof findNext) => {
    setReplaced(null);
    move(view);
    originRef.current = view.state.selection.main.from;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (runScopeHandlers(view, event.nativeEvent, "search-panel")) {
      event.preventDefault();
      return;
    }
    if (event.key === "Enter" && event.target === fieldRef.current) {
      event.preventDefault();
      step(event.shiftKey ? findPrevious : findNext);
    }
  };

  const status =
    replaced !== null
      ? `${formatCount(replaced)} replaced`
      : !query.search
        ? ""
        : !query.valid
          ? "Not a pattern"
          : matches.length === 0
            ? "None"
            : `${formatCount(Math.max(0, current) + 1)} of ${formatCount(matches.length)}`;
  const none = matches.length === 0;

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the bar's keys
    <div
      className="find-bar"
      role="search"
      aria-label="Find in this text"
      onKeyDown={handleKeyDown}
    >
      <div className="find-bar__row">
        <span className="find-bar__field">
          <Icon icon={iconSearch} className="find-bar__icon" />
          <input
            ref={fieldRef}
            // CodeMirror focuses the field with this name when Ctrl+F is pressed again.
            {...{ "main-field": "true" }}
            className={classNames("find-bar__input", query.regexp && "find-bar__input--mono")}
            placeholder="Find"
            aria-label="Find"
            aria-invalid={Boolean(query.search) && !query.valid}
            autoComplete="off"
            spellCheck={false}
            value={query.search}
            onChange={(event) => search({ search: event.target.value })}
          />
          <span className="find-bar__count" role="status">
            {status}
          </span>
          {OPTIONS.map(({ option, icon, label }) => (
            <IconButton
              key={option}
              icon={icon}
              label={label}
              size="2xs"
              variant="ghost"
              pressed={query[option]}
              onClick={() => search({ [option]: !query[option] })}
            />
          ))}
        </span>
        <IconButton
          icon={iconChevronUp}
          label="Previous match"
          size="xs"
          variant="ghost"
          disabled={none}
          onClick={() => step(findPrevious)}
        />
        <IconButton
          icon={iconChevronDown}
          label="Next match"
          size="xs"
          variant="ghost"
          disabled={none}
          onClick={() => step(findNext)}
        />
        <IconButton
          icon={iconX}
          label="Close find"
          shortcut={SHORTCUTS.close}
          size="xs"
          variant="ghost"
          data-find-close=""
          onClick={() => closeSearchPanel(view)}
        />
      </div>
      {editable && (
        <div className="find-bar__row">
          <TextInput
            size="sm"
            className="find-bar__replace"
            placeholder="Replace with"
            aria-label="Replace with"
            autoComplete="off"
            spellCheck={false}
            value={query.replace}
            onChange={(event) => {
              const { caseSensitive, wholeWord, regexp } = query;
              const next = new SearchQuery({
                ...{ search: query.search, caseSensitive, wholeWord, regexp },
                replace: event.target.value,
                literal: true,
              });
              view.dispatch({ effects: setSearchQuery.of(next) });
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.ctrlKey || event.metaKey) return;
              event.preventDefault();
              step(replaceNext);
            }}
          />
          <Button size="sm" disabled={none} onClick={() => step(replaceNext)}>
            Replace
          </Button>
          <Button
            size="sm"
            disabled={none}
            onClick={() => {
              replaceAll(view);
              setReplaced(matches.length);
            }}
          >
            All
          </Button>
        </div>
      )}
    </div>
  );
}
