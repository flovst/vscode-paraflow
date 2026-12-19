import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  SearchQuery,
  searchPanelOpen,
  selectMatches,
  setSearchQuery,
} from "@codemirror/search";
import {
  EditorSelection,
  StateEffect,
  StateField,
  type ChangeDesc,
  type EditorState,
} from "@codemirror/state";
import {
  EditorView,
  runScopeHandlers,
  type Panel,
  type ViewUpdate,
} from "@codemirror/view";
import {
  createDocumentSearchBar,
  isPressed,
  setPressed,
} from "./documentSearchBar";

interface SearchRange {
  from: number;
  to: number;
}

// A source search can select text inside an atomic block widget. Reveal that
// block until the next edit/selection so CM can paint the exact source match.
export const editorSearchReveal = StateField.define<SearchRange | null>({
  create: () => null,
  update(value, tr) {
    if (tr.isUserEvent('select.search')) {
      const range = tr.newSelection.main;
      return range.empty ? null : { from: range.from, to: range.to };
    }
    return tr.docChanged || tr.selection ? null : value;
  },
});

const setSearchScope = StateEffect.define<readonly SearchRange[] | undefined>();
export const editorSearchSelectionScope = StateField.define<
  readonly SearchRange[] | undefined
>({
  create: () => undefined,
  update(scope, transaction) {
    if (scope && transaction.docChanged)
      scope = mapSearchScope(scope, transaction.changes);
    for (const effect of transaction.effects)
      if (effect.is(setSearchScope)) scope = effect.value;
    return scope;
  },
});

function mapSearchScope(scope: readonly SearchRange[], changes: ChangeDesc) {
  return scope.map(({ from, to }) => ({
    from: changes.mapPos(from, -1),
    to: changes.mapPos(to, 1),
  }));
}

function inSearchScope(
  _match: string,
  state: EditorState,
  from: number,
  to: number,
) {
  return (
    !searchPanelOpen(state) ||
    !!state
      .field(editorSearchSelectionScope)
      ?.some((range) => range.from <= from && to <= range.to)
  );
}

export function openEditorFind(view: EditorView): boolean {
  const input = view.dom.querySelector<HTMLInputElement>(
    '.paraflow-document-search:not([aria-hidden="true"]) input[name="search"]',
  );
  if (!input) {
    const query = getSearchQuery(view.state);
    if (query.test === inSearchScope)
      view.dispatch({
        effects: [
          setSearchScope.of(undefined),
          setSearchQuery.of(new SearchQuery({ ...query, test: undefined })),
        ],
      });
    return openSearchPanel(view);
  }
  input.focus();
  input.select();
  return true;
}

export function toggleEditorFind(view: EditorView): boolean {
  if (!searchPanelOpen(view.state)) return openEditorFind(view);
  view.dom
    .querySelector<HTMLButtonElement>(
      '.paraflow-document-search:not([aria-hidden="true"]) [data-paraflow-search-close]',
    )!
    .click();
  view.focus();
  return true;
}

export function openEditorReplace(view: EditorView): boolean {
  if (view.state.readOnly) return false;
  if (!searchPanelOpen(view.state)) openEditorFind(view);
  const panel = view.dom.querySelector(
    ".cm-panels-top .paraflow-document-search",
  )!;
  const disclosure = panel.querySelector<HTMLButtonElement>(
    "button[data-search-replace-toggle]",
  )!;
  if (disclosure.getAttribute("aria-expanded") === "false") disclosure.click();
  panel.querySelector<HTMLInputElement>('input[name="replace"]')!.focus();
  return true;
}

function preserveReplacementCase(match: string, replacement: string): string {
  for (const separator of ["-", "_"]) {
    const matchParts = match.split(separator);
    const replacementParts = replacement.split(separator);
    if (
      matchParts.length > 1 &&
      matchParts.length === replacementParts.length
    ) {
      return matchParts
        .map((part, index) =>
          preserveReplacementCase(part, replacementParts[index]),
        )
        .join(separator);
    }
  }
  if (!match || match.toLowerCase() === match.toUpperCase()) return replacement;
  if (match === match.toUpperCase()) return replacement.toUpperCase();
  if (match === match.toLowerCase()) return replacement.toLowerCase();
  const initial = match[0];
  if (initial === initial.toUpperCase())
    return replacement.slice(0, 1).toUpperCase() + replacement.slice(1);
  return replacement.slice(0, 1).toLowerCase() + replacement.slice(1);
}

type ReplaceableMatch = SearchRange & {
  precise?: boolean;
  match?: RegExpExecArray;
};

function searchReplacement(query: SearchQuery, captures?: RegExpExecArray) {
  const replacement = query.literal
    ? query.replace
    : query.replace.replace(/\\([nrt\\])/g, (_, escaped: string) => {
        return { n: "\n", r: "\r", t: "\t", "\\": "\\" }[escaped]!;
      });
  if (!captures) return replacement;
  return replacement.replace(/\$([$&]|\d+)/g, (token, reference: string) => {
    if (reference === "&") return captures[0];
    if (reference === "$") return "$";
    for (let length = reference.length; length > 0; length--) {
      const index = Number(reference.slice(0, length));
      if (index > 0 && index < captures.length)
        return (captures[index] ?? "") + reference.slice(length);
    }
    return token;
  });
}

export function createEditorSearchPanel(
  view: EditorView,
  onError: (error: unknown) => void,
  useDefaultBindings: boolean,
): Panel {
  const document = view.dom.ownerDocument!;
  const bar = createDocumentSearchBar(document, onError);
  bar.close.dataset.paraflowSearchClose = "";
  bar.input.name = "search";
  bar.input.setAttribute("main-field", "");
  const disclosure = bar.button(
    "editor-search-toggle-replace",
    "Show or hide replacement",
    bar.icon("chevron-right"),
  );
  disclosure.setAttribute("data-search-replace-toggle", "");
  bar.box.prepend(disclosure);
  const { matchCase, regexp, wholeWord } = bar;
  const filterSelection = bar.toggle(
    "selection",
    "editor-search-in-selection",
    "Find in Selection",
    bar.icon("list-selection"),
  );
  bar.actions.insertBefore(filterSelection, bar.close);
  const selectAll = bar.button(
    "editor-search-select-all",
    "Select all",
    bar.icon("multiple-windows"),
  );
  bar.actions.insertBefore(selectAll, bar.close);
  const replaceRow = document.createElement("div");
  replaceRow.className = "paraflow-document-search-row";
  const replacement = bar.textField("text", "editor-search-replace", "Replace");
  replacement.name = "replace";
  const preserveCase = bar.toggle(
    "preserve-case",
    "editor-search-preserve-case",
    "Preserve Case",
    "AB",
  );
  const replace = bar.button(
    "editor-search-replace",
    "Replace",
    bar.icon("replace"),
  );
  const replaceEvery = bar.button(
    "editor-search-replace-all",
    "Replace all",
    bar.icon("replace-all"),
  );
  const replaceActions = document.createElement("div");
  replaceActions.className = "paraflow-document-search-actions";
  replaceActions.append(replace, replaceEvery);
  replaceRow.append(bar.fieldGroup(replacement, preserveCase), replaceActions);
  bar.rows.append(replaceRow);

  let selectionCandidate = view.state.selection.ranges.filter(
    (range) => !range.empty,
  );
  let replacementExpanded = false;
  let previousQuery: SearchQuery | undefined;
  let previousDoc = view.state.doc;
  let matches = new Map<number, ReplaceableMatch & { index: number }>();

  function setReplaceExpanded(shown: boolean) {
    replacementExpanded = shown;
    disclosure.setAttribute("aria-expanded", String(shown));
    replaceRow.hidden = !shown || view.state.readOnly;
  }
  disclosure.addEventListener("click", () =>
    setReplaceExpanded(!replacementExpanded),
  );
  setReplaceExpanded(false);

  function updateQuery(updateScope = false) {
    const previous = getSearchQuery(view.state);
    const query = new SearchQuery({
      search: bar.input.value,
      replace: replacement.value,
      caseSensitive: isPressed(matchCase),
      regexp: isPressed(regexp),
      wholeWord: isPressed(wholeWord),
      literal: previous.literal,
      test: isPressed(filterSelection) ? inSearchScope : undefined,
    });
    const effects: StateEffect<unknown>[] = [];
    if (updateScope)
      effects.push(
        setSearchScope.of(
          isPressed(filterSelection) ? selectionCandidate : undefined,
        ),
      );
    if (!previous.eq(query)) effects.push(setSearchQuery.of(query));
    if (effects.length) view.dispatch({ effects });
  }

  function refresh(update?: ViewUpdate) {
    const { state } = view;
    if (update?.docChanged)
      selectionCandidate = selectionCandidate
        .map((range) => range.map(update.changes))
        .filter((range) => !range.empty);
    if (
      update?.selectionSet &&
      !bar.dom.contains(view.root.activeElement) &&
      update.transactions.some(
        (transaction) =>
          transaction.selection &&
          !transaction.isUserEvent("select.search") &&
          !transaction.isUserEvent("input.replace"),
      )
    ) {
      selectionCandidate = state.selection.ranges.filter(
        (range) => !range.empty,
      );
    }
    const query = getSearchQuery(state);
    if (query !== previousQuery) {
      if (bar.input.value !== query.search) bar.input.value = query.search;
      if (replacement.value !== query.replace)
        replacement.value = query.replace;
      setPressed(matchCase, query.caseSensitive);
      setPressed(regexp, query.regexp);
      setPressed(wholeWord, query.wholeWord);
      setPressed(filterSelection, query.test === inSearchScope);
    }
    if (
      !previousQuery ||
      previousQuery.search !== query.search ||
      previousQuery.caseSensitive !== query.caseSensitive ||
      previousQuery.regexp !== query.regexp ||
      previousQuery.wholeWord !== query.wholeWord ||
      previousQuery.literal !== query.literal ||
      previousQuery.test !== query.test ||
      previousDoc !== state.doc
    ) {
      matches = new Map();
      if (query.valid) {
        const cursor = query.getCursor(state);
        for (let result = cursor.next(); !result.done; result = cursor.next()) {
          const match: ReplaceableMatch = result.value;
          matches.set(match.from, { ...match, index: matches.size + 1 });
        }
      }
    }
    previousQuery = query;
    previousDoc = state.doc;
    const selection = state.selection.main;
    const match = matches.get(selection.from);
    bar.showResult(
      match?.to === selection.to ? match.index : 0,
      matches.size,
      !!query.search && !query.valid,
    );
    selectAll.disabled = matches.size === 0;
    replace.disabled = replaceEvery.disabled =
      state.readOnly || matches.size === 0;
    disclosure.hidden = state.readOnly;
    replaceRow.hidden = state.readOnly || !replacementExpanded;
    filterSelection.disabled =
      !selectionCandidate.length && !isPressed(filterSelection);
  }

  function replacePreservingCase(all: boolean): boolean {
    const { state } = view;
    if (state.readOnly || matches.size === 0) return false;
    const query = getSearchQuery(state);
    const { from, to } = state.selection.main;
    const matchAtSelection = matches.get(from);
    const current = matchAtSelection?.to === to ? matchAtSelection : undefined;
    const targets = all
      ? Array.from(matches.values())
      : current
        ? [current]
        : [];
    const changes = state.changes(
      targets
        .filter((match) => match.precise !== false)
        .map((match) => ({
          from: match.from,
          to: match.to,
          insert: preserveReplacementCase(
            state.sliceDoc(match.from, match.to),
            searchReplacement(query, match.match),
          ),
        })),
    );
    if (all && changes.empty) return false;
    const next =
      !all &&
      (Array.from(matches.values()).find(
        (match) => match.from >= to && match !== current,
      ) ??
        matches.values().next().value);
    const selection =
      next && next !== current
        ? EditorSelection.single(next.from, next.to).map(changes)
        : undefined;
    if (!selection && changes.empty) return false;
    view.dispatch({
      changes,
      selection,
      effects: selection
        ? EditorView.scrollIntoView(selection.main, { y: "center" })
        : undefined,
      userEvent: all ? "input.replace.all" : "input.replace",
    });
    return true;
  }
  function runReplace(all: boolean): boolean {
    return isPressed(preserveCase)
      ? replacePreservingCase(all)
      : (all ? replaceAll : replaceNext)(view);
  }
  function closePanel() {
    bar.conceal(view.dom, "paraflow-editor-search-leaving");
    closeSearchPanel(view);
  }

  for (const control of [matchCase, regexp, wholeWord])
    control.addEventListener("click", () => updateQuery());
  filterSelection.addEventListener("click", () => updateQuery(true));
  bar.input.addEventListener("input", () => updateQuery());
  replacement.addEventListener("input", () => updateQuery());
  bar.previous.addEventListener("click", () => findPrevious(view));
  bar.next.addEventListener("click", () => findNext(view));
  bar.close.addEventListener("click", closePanel);
  replace.addEventListener("click", () => runReplace(false));
  replaceEvery.addEventListener("click", () => runReplace(true));
  selectAll.addEventListener("click", () => selectMatches(view));
  bar.dom.addEventListener("keydown", (raw) => {
    const event = raw as KeyboardEvent;
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229)
      return;
    if (
      event.key === "Escape" &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      closePanel();
      event.preventDefault();
      event.stopPropagation();
    } else if (event.key === "Enter" && event.target === bar.input) {
      (event.shiftKey ? findPrevious : findNext)(view);
      event.preventDefault();
    } else if (event.key === "Enter" && event.target === replacement) {
      runReplace(false);
      event.preventDefault();
    } else if (
      useDefaultBindings &&
      runScopeHandlers(view, event, "search-panel")
    ) {
      event.preventDefault();
    }
  });

  refresh();
  return {
    dom: bar.dom,
    top: true,
    mount() {
      bar.reveal();
      bar.input.focus();
      bar.input.select();
    },
    update: refresh,
    destroy: bar.destroy,
  };
}
