import { createDocumentTailExtension, enterDocumentTail, restoreDocumentTailFocus } from "./features/paragraph/virtualTail";
import { documentTail } from "./features/paragraph/documentTail";
import { documentText } from "../markdown/documentText";
import {
  defaultKeymap,
  history,
  historyKeymap,
  redo,
  redoDepth,
  selectAll,
  undo,
  undoDepth,
} from "@codemirror/commands";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import {
  openSearchPanel,
  searchKeymap,
  selectSelectionMatches,
  findNext,
  findPrevious,
  gotoLine,
  search,
} from "@codemirror/search";
import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  Text,
  Transaction,
  Prec,
} from "@codemirror/state";
import {
  EditorView,
  ViewPlugin,
  drawSelection,
  keymap,
  runScopeHandlers,
  type EditorViewConfig,
  type ViewUpdate,
} from "@codemirror/view";

import type { EditorSession, SourceChange } from "./session";
import {
  wikiSourcePointerHit,
  type LivePreviewDependencies,
} from "./livePreview";
import {
  cancelWikiSourcePointer,
  isWikiSourcePointerEvent,
} from "./interaction/wikiSourcePointer";
import {
  createLinkGestureController,
  markLinkGestureReplay,
  type EditorLinkRuntime,
  type LinkGestureHit,
} from "./links/interaction";
import {
  buildSourceLinkIndex,
  sourceLinkAt,
  type SourceLink,
} from "./links/sourceModel";
import {
  createPreviewLinkNavigation,
  type PreviewLinkNavigationDependencies,
  type LinkNavigationStatus,
} from "../preview/linkNavigation";
import type { MarkdownTarget } from "../preview/resourceResolver";
import { findMarkdownFragment, listMarkdownHeadings } from "./links/fragments";
import {
  createEditorOutlineSource,
  createOutlineScroller,
  outlineHeadingInset,
  type EditorOutlineHeading,
  type EditorOutlineSource,
} from "./outline";
import { outlineSectionMove } from "./outlineSection";
import type { ReadingCodeSource } from "./features/codeBlock/model";
import type { TableWrapPreference } from "./features/table/wrapPreference";
import { sourceAppearance } from "./features/sourceAppearance";
import type { ResourceContext } from "../preview/resourceResolver";
import { htmlTableContext } from "./features/table/htmlContext";
import { htmlTableSelectionSync } from "./features/table/htmlEffects";
import {
  createHtmlTableCommonExtension,
  htmlTableFocus,
  htmlTableGridSelection,
} from "./features/table/htmlState";
import {
  runHtmlTableAction,
  selectHtmlTableCell,
  runHtmlTableCellInput,
  confirmHtmlTableMerge,
  type HtmlTableTarget,
  type HtmlTableAction,
  type HtmlTableActionResult,
  type HtmlTableMergeTicket,
  type HtmlTableCellInputKind,
  type HtmlTableCellInputResult,
} from "./features/table/htmlTransaction";
import {
  codeBlockTextAt,
  codeHighlightContext,
} from "./features/codeBlock/context";
import {
  createCodeCompositionExtension,
  codeCompositionPrefix,
  codeCompositionAccounting,
} from "./features/codeBlock/composition";
import { buildCodeBlockModel } from "./features/codeBlock/sourceModel";
import { codeInputComposing } from "./features/codeBlock";
import { calloutContext } from "./features/callout/context";
import { changeCalloutType, removeCallout } from "./features/callout/commands";
import {
  calloutFolded,
  calloutFoldRange,
  runCalloutFoldToggle,
} from "./features/callout/folding";
import {
  createCodeBlockCommonExtension,
  codeBlockOptions,
  clearCodeVirtualBodies,
} from "./features/codeBlock/state";
import {
  codeDisplayOptions,
  DEFAULT_EDITOR_DISPLAY,
  type EditorDisplayPreference,
} from "./displayPreference";
import { editorContentOptions } from "./contentOptions";
import { selectedTextDrag } from "./interaction/selectedTextDrag";
import { clearCodeDraft } from "./features/codeBlock/draft";
import { blockDisplayExtension } from "./blockDisplay";
import {
  documentFrontmatter,
  externalSyntaxRanges,
  markdownMathModel,
} from "./markdownContext";
import { editorFeatures } from "./features";
import {
  createParagraphStateExtension,
  paragraphCreatedBodies,
  restoreEmptyBodies,
  restoreParagraphSelection,
} from "./features/paragraph";
import {
  createStructuredListCommonExtension,
  runListCheckbox,
} from "./features/structuredList";
import { createTableCommonExtension } from "./features/table/state";
import {
  createTableHistoryExtension,
  selectTableCell,
  runTableCreation,
} from "./features/table/transaction";
import {
  focusMarkdownTable,
  markdownTableCellView,
  restoreMarkdownTableFocus,
} from "./features/table/presentation";
import { tableContext } from "./features/table/context";
import { tableFocus } from "./features/table/state";
import { createTableKeyboardExtension } from "./features/table/keyboard";
import {
  createHtmlTablePresentationExtension,
  htmlTableCellView,
  restoreHtmlTableFocus,
} from "./features/table/htmlPresentation";
import { focusTableExit } from "./features/table/exitView";
import { clearCreatedListBodies, listHistoryEffects, listHistoryStep } from "./features/structuredList/state";
import { clearListFolds } from "./features/structuredList/folding";
import { restoreListSelection } from "./features/structuredList/context";
import { restoreQuoteSelection } from "./features/quote/restoreSelection";
import {
  clearCalloutFolds,
  createCalloutFoldingCommonExtension,
} from "./features/callout/folding";
import { createQuoteCommonExtension } from "./features/quote";
import { clearQuoteBodies, quoteCreatedBodies, restoreCreatedQuoteBodies } from "./features/quote/state";
import { clearQuoteDraft } from "./features/quote/draft";
import { createHeadingStateExtension } from "./features/heading";
import { createCompositionEnterExtension } from "./interaction/compositionEnter";
import {
  checkpointOrdinaryCompositionHistory,
  createOrdinaryCompositionHistoryExtension,
} from "./interaction/ordinaryCompositionHistory";
import { READING_VIEW_KATEX_CSS } from "../preview/styles";
import { getL10nId } from "../utils/locale";
import {
  createEditorSearchPanel,
  editorSearchSelectionScope,
  openEditorFind,
  toggleEditorFind,
  openEditorReplace,
} from "./codeMirrorSearch";
import { editorSearchReveal } from "./searchReveal";
import {
  planHeadingLevel,
  type HeadingLevel,
} from "./features/heading/commands";
import {
  canEditInlineMarkdown,
  planEditorFormatCommand,
  type EditorFormatCommand,
} from "./formatCommands";
import {
  armInlineFormatInput,
  cancelInlineFormatInput,
  checkpointInlineFormatInput,
  createInlineFormatInputExtension,
  pendingInlineFormat,
  type InlineFormatInputMark,
} from "./inlineFormatInput";
import {
  matchEditorShortcut,
  type EditorShortcutBindings,
  type EditorShortcutCommand,
} from "./shortcuts";
import { remoteReplacementChanges } from "./remoteSync";
import {
  createEditorInputHandoff,
  getEditorInputCoordinator,
  type EditorInputCoordinator,
} from "./inputHandoff";

export interface SourceEditorPort {
  getText(): string;
  replaceText(text: string, changes?: readonly SourceChange[]): void;
  setReadOnly(readOnly: boolean): void;
  onChange(listener: (changes: readonly SourceChange[]) => void): () => void;
  onBlur(listener: () => void): () => void;
  destroy(): void;
}

export interface SourceEditorBinding {
  destroy(): void;
}

export interface CodeMirrorViewBinding extends SourceEditorBinding {
  outline?: EditorOutlineSource;
  focus(isCurrent?: () => boolean): Promise<void>;
  navigateFragment(fragment: string): void;
  revealSourceRange(target: number | { anchor: number; head: number }): void;
  prepareToLeave(): void | Promise<void>;
  whenInputSettled(): void | Promise<void>;
  restoreEditingSelection(
    selection: { anchor: number; head: number },
    history?: { before: string },
  ): void;
  canEditInlineMarkdown(): boolean;
  contextState?(
    point?: { x: number; y: number },
    target?: Element,
  ): EditorContextState;
  viewState(): {
    selection: { anchor: number; head: number };
    scrollTop: number;
    scrollLeft: number;
    scrollAnchor?: { position: number; offset: number };
  };
  restoreViewState(state: {
    selection?: { anchor: number; head: number };
    scrollTop?: number;
    scrollLeft?: number;
    scrollAnchor?: { position: number; offset: number };
  }): void;
  runCommand(command: EditorShortcutCommand): boolean;
  toggleFind(): boolean;
  requestMeasure(): void;
  readingCodeSource(): ReadingCodeSource;
  setMode(mode: "source" | "live"): void;
  selection(): { from: number; to: number; text: string };
  moveCaretToPoint?(point: { x: number; y: number }): boolean;
  revision(): number;
  applyEdit(edit: SourceChange, expectedRevision: number): boolean;
  insertTable(): boolean;
  htmlTableTarget(tableFrom: number): HtmlTableTarget | null;
  htmlTableAction(
    target: HtmlTableTarget,
    action: HtmlTableAction,
  ): HtmlTableActionResult;
  htmlTableCellInput(
    target: HtmlTableTarget,
    row: number,
    column: number,
    from: number,
    to: number,
    text: string,
    kind: HtmlTableCellInputKind,
  ): HtmlTableCellInputResult;
  finishHtmlTableMerge(
    ticket: HtmlTableMergeTicket,
    confirmed: boolean,
  ): HtmlTableActionResult;
}

export interface EditorContextState {
  readonly composing: boolean;
  readonly editable: boolean;
  readonly selection: boolean;
  readonly undo: boolean;
  readonly redo: boolean;
  readonly prepareEdit: () => boolean;
  readonly run: (command: "undo" | "redo" | "select-all") => void;
  readonly link?: { readonly destination: string; readonly open: () => void };
  readonly code?: string;
  readonly calloutType?: {
    readonly current: string;
    readonly change: (type: string) => void;
  };
  readonly callout?: { readonly folded: boolean; readonly toggle: () => void };
}

export interface CodeMirrorSourceViewDependencies {
  createView(config: EditorViewConfig): EditorView;
}

export interface EditorLinkDependencies extends Omit<
  PreviewLinkNavigationDependencies,
  "clearStatus" | "showStatus" | "onError" | "navigateFragment"
> {
  resolveResource(source: string): MarkdownTarget;
  statusText(status: LinkNavigationStatus): string;
  isCurrent(): boolean;
  recordFragment?(navigate: () => void): void;
}

export interface CodeMirrorViewDependencies {
  hostExtensions?: import("@codemirror/state").Extension;
  /** Host experiment: leave search shortcuts to VS Code's webview find widget. */
  nativeFind?: boolean;
  renderDiagram?: import("./mermaidPreview").DiagramRenderer;
  editorDisplay?: EditorDisplayPreference;
  confirmMerge?: () => boolean;
  links?: EditorLinkDependencies;
  inputCoordinator?: EditorInputCoordinator;
  shortcuts?: {
    bindings(): EditorShortcutBindings;
    run(command: EditorShortcutCommand, repeat: boolean): boolean;
  };
  tableAutoWrap?: TableWrapPreference;
  htmlTableResources?: ResourceContext;
  createView?: (config: EditorViewConfig) => EditorView;
  livePreview?: LivePreviewDependencies;
}

function ignoresOwnedTableDOMSelection(
  view: EditorView,
  transaction: Transaction,
): boolean {
  if (
    !transaction.startState.readOnly ||
    transaction.docChanged ||
    transaction.effects.length ||
    transaction.annotation(Transaction.userEvent) !== "select" ||
    !transaction.selection ||
    transaction.selection.ranges.length !== 1 ||
    !transaction.selection.main.empty
  )
    return false;
  const state = transaction.startState,
    htmlFocus = htmlTableFocus(state),
    focus = htmlFocus ?? tableFocus(state);
  if (
    !focus ||
    transaction.selection.main.head !== state.doc.lineAt(focus.tableFrom).from
  )
    return false;
  const index = htmlFocus
      ? htmlTableContext(state)!.tables.findIndex(
          (entry) => entry.table.syntax.from === focus.tableFrom,
        )
      : tableContext(state)!.tables.findIndex(
          (entry) => entry.syntax.from === focus.tableFrom,
        ),
    input = htmlFocus
      ? htmlTableCellView(view, index, focus.row, focus.column)
      : markdownTableCellView(view, index, focus.row, focus.column),
    document = view.dom.ownerDocument!,
    selection = document.getSelection();
  // Readonly CM layout can map a cell's native selection to its whole widget.
  return !!(
    input &&
    input.dom.contains(document.activeElement) &&
    selection &&
    input.dom.contains(selection.anchorNode) &&
    input.dom.contains(selection.focusNode)
  );
}

function createLinkExtension(links: EditorLinkRuntime, invalidate: () => void, live: boolean) {
  return ViewPlugin.define((view) => {
    const document = view.dom.ownerDocument!;
    const window = document.defaultView!;
    type Hit = LinkGestureHit & { link: SourceLink; token: object };
    const owns = (node: EventTarget | null): node is Node => {
      if (!(node instanceof window.Node)) return false;
      const target = node as Node;
      if (!view.contentDOM.contains(target)) return false;
      const element =
        target.nodeType === 1 ? (target as Element) : target.parentElement;
      return (
        element?.closest(
          '.cm-content, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]',
        ) === view.contentDOM
      );
    };
    const gesture = createLinkGestureController<Hit>({
      root: view.dom,
      ignoreEvent: isWikiSourcePointerEvent,
      openOnPlainClick: () =>
        live && !view.state.facet(editorContentOptions).editLinksOnPlainClick,
      hit(event, phase) {
        const surface =
          phase === "press"
            ? event.target
            : document.elementFromPoint(event.clientX, event.clientY);
        if (!owns(surface)) return null;
        const caret = document.caretPositionFromPoint(
          event.clientX,
          event.clientY,
        );
        if (!caret || !owns(caret.offsetNode)) return null;
        const wiki = wikiSourcePointerHit(caret.offsetNode);
        const position = wiki
          ? wiki.map.source.from
          : view.posAtDOM(caret.offsetNode, caret.offset);
        const index = links.index(view.state);
        const link = sourceLinkAt(index, position);
        return link
          ? {
              doc: view.state.doc,
              context: index,
              owner: view,
              token: links.token,
              kind: link.kind,
              from: link.from,
              to: link.to,
              destination: link.destination,
              link,
            }
          : null;
      },
      isCurrent: (hit) =>
        links.isActive() &&
        view.state.doc === hit.doc &&
        links.index(view.state) === hit.context &&
        hit.owner === view &&
        hit.token === links.token,
      isComposing: () => view.composing || view.compositionStarted,
      ownsFocus: owns,
      onPress(event, hit, intent) {
        // Wiki's own pointer extension replays its exact mapped source position.
        if (!intent || (live && hit.link.kind === "wiki")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const replay = markLinkGestureReplay(
          new window.MouseEvent("mousedown", {
            bubbles: true,
            cancelable: true,
            button: 0,
            buttons: event.buttons,
            detail: event.detail,
            shiftKey: event.shiftKey,
            clientX: event.clientX,
            clientY: event.clientY,
            screenX: event.screenX,
            screenY: event.screenY,
          }),
        );
        view.contentDOM.dispatchEvent(replay);
      },
      open: (hit) => links.openSource(hit.link),
    });
    return {
      update(update) {
        // Cancel stale gestures immediately. Compute destinations only when a
        // link is used or the viewport needs to resolve a reference.
        if (
          update.docChanged ||
          syntaxTree(update.startState) !== syntaxTree(update.state) ||
          update.transactions.some((transaction) => transaction.reconfigured)
        ) {
          gesture.cancel();
          invalidate();
        }
      },
      destroy: () => gesture.destroy(),
    };
  });
}

const remoteSync = Annotation.define<boolean>();

interface LiveKatexStyle {
  element: HTMLLinkElement;
  references: number;
}

const liveKatexStyles = new WeakMap<Document, LiveKatexStyle>();

function retainLiveKatexStyle(frameDocument: Document): () => void {
  let entry = liveKatexStyles.get(frameDocument);
  if (entry === undefined) {
    const head = frameDocument.head;
    if (head === null) throw new Error("EDITOR_IFRAME_HEAD_MISSING");
    const element = frameDocument.createElement("link");
    element.setAttribute("rel", "stylesheet");
    element.setAttribute("href", READING_VIEW_KATEX_CSS);
    element.setAttribute("data-paraflow-live-katex", "true");
    head.append(element);
    entry = { element, references: 0 };
    liveKatexStyles.set(frameDocument, entry);
  }
  entry.references += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    entry.references -= 1;
    if (entry.references > 0) return;
    entry.element.remove();
    liveKatexStyles.delete(frameDocument);
  };
}

export function sourceChangesFromUpdate(
  update: Pick<ViewUpdate, "docChanged" | "changes">,
): SourceChange[] {
  if (!update.docChanged) return [];
  const changes: SourceChange[] = [];
  update.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    changes.push({
      from: fromA,
      to: toA,
      insert: inserted.sliceString(0, inserted.length, "\n"),
    });
  });
  return changes;
}

export function bindSourceEditor(
  session: EditorSession,
  editor: SourceEditorPort,
  onError: (error: unknown) => void,
): SourceEditorBinding {
  const removeChange = editor.onChange((changes) => session.apply(changes));
  const removeBlur = editor.onBlur(() => {
    void session.requestAutomaticSave().catch(onError);
  });
  let readOnly = !session.snapshot().editingEnabled;
  let synchronizedRevision = session.snapshot().revision;
  const unsubscribe = session.subscribe((snapshot) => {
    const nextReadOnly = !snapshot.editingEnabled;
    if (nextReadOnly !== readOnly) {
      readOnly = nextReadOnly;
      editor.setReadOnly(nextReadOnly);
    }
    const latest = session.snapshot();
    if (latest.editorText !== editor.getText()) {
      const change = snapshot.sourceChange;
      if (
        change &&
        change.baseRevision === synchronizedRevision &&
        change.revision === latest.revision &&
        snapshot.revision === latest.revision
      ) {
        editor.replaceText(latest.editorText, change.changes);
      } else {
        editor.replaceText(latest.editorText);
      }
      // Composition can defer a replacement. Only advance after it took effect.
      if (latest.editorText !== editor.getText()) return;
    }
    synchronizedRevision = latest.revision;
  });
  let destroyed = false;
  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unsubscribe();
      removeBlur();
      removeChange();
      editor.destroy();
    },
  };
}

export function mountCodeMirrorView(
  mode: "source" | "live",
  frameDocument: Document,
  parent: HTMLElement,
  session: EditorSession,
  onError: (error: unknown) => void,
  dependencies: CodeMirrorViewDependencies = {
    createView: (config) => new EditorView(config),
  },
): CodeMirrorViewBinding {
  const initial = session.snapshot();
  const documentElement = frameDocument.documentElement as HTMLElement;
  const frameBody = frameDocument.body;
  if (documentElement && frameBody) {
    documentElement.style.backgroundColor =
      "var(--paraflow-background, Canvas)";
    documentElement.style.color = "var(--paraflow-foreground, CanvasText)";
    documentElement.style.height = "100%";
    frameBody.style.margin = "0";
    frameBody.style.width = "100%";
    frameBody.style.height = "100%";
    frameBody.style.backgroundColor = "var(--paraflow-background, Canvas)";
    frameBody.style.color = "var(--paraflow-foreground, CanvasText)";
  }
  if (parent.style) {
    parent.style.width = "100%";
    parent.style.height = "100%";
    parent.style.minWidth = "0";
    parent.style.position = "relative";
    parent.style.backgroundColor = "var(--paraflow-background, Canvas)";
    parent.style.color = "var(--paraflow-foreground, CanvasText)";
  }
  let commandRevision = 0;
  // Exiting an item can create a body in its parent quote or at document level.
  // Restore it in the same transaction, before Live normalizes the caret.
  function listHistoryLayout(state: EditorState) {
    return {
      doc: state.doc,
      selection: state.selection,
      effects: [
        ...listHistoryEffects(state),
        restoreCreatedQuoteBodies.of(quoteCreatedBodies(state)),
        restoreEmptyBodies.of(paragraphCreatedBodies(state)),
      ],
    };
  }
  type ListLayout = ReturnType<typeof listHistoryLayout>;
  let lastListStep: { before: ListLayout; after: ListLayout } | undefined;
  let currentMode = mode;
  let destroyed = false;
  // The update listener is installed before the scroll DOM exists.
  // eslint-disable-next-line prefer-const
  let refreshOutline: (() => void) | undefined;
  // eslint-disable-next-line prefer-const
  let cancelOutlineScroll: (() => void) | undefined;
  let sourceSelectionBeforeProjection:
    | { original: EditorSelection; projected: EditorSelection }
    | undefined;
  let pendingScroll:
    | {
        scrollTop: number;
        scrollLeft: number;
        scrollAnchor?: { position: number; offset: number };
      }
    | undefined;
  let requestScrollRestore: (() => void) | undefined;
  let linkToken: object = {};
  const linkStatus = dependencies.links
    ? frameDocument.createElement("div")
    : undefined;
  if (linkStatus) {
    linkStatus.setAttribute("role", "status");
    linkStatus.dataset.paraflowLinkStatus = "true";
    linkStatus.hidden = true;
    parent.append(linkStatus);
  }
  const clearLinkStatus = () => {
    if (linkStatus) {
      linkStatus.textContent = "";
      linkStatus.hidden = true;
    }
  };
  const showLinkStatus = (status: LinkNavigationStatus): void => {
    if (links!.isActive()) {
      linkStatus!.textContent = dependencies.links!.statusText(status);
      linkStatus!.hidden = false;
    }
  };
  const links: EditorLinkRuntime | undefined = dependencies.links && {
    get token() {
      return linkToken;
    },
    index(state) {
      return buildSourceLinkIndex(state.doc, syntaxTree(state));
    },
    isActive: () =>
      !destroyed &&
      parent.isConnected &&
      !parent.hidden &&
      dependencies.links!.isCurrent(),
    openSource(link) {
      if (links!.isActive())
        navigator!.open(
          link.kind === "wiki"
            ? link.destination.startsWith("#")
              ? { kind: "fragment", fragment: link.destination.slice(1) }
              : { kind: "wiki", target: link.destination }
            : dependencies.links!.resolveResource(link.destination),
        );
    },
    openTarget(target) {
      if (links!.isActive()) navigator!.open(target);
    },
  };
  function goToFragment(fragment: string) {
    const { state } = view;
    const tree =
      ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state);
    const position = findMarkdownFragment(state.doc, tree, fragment);
    if (position === undefined) {
      showLinkStatus({ kind: "fragment-missing", fragment });
      return;
    }
    const navigate = () => {
      cancelScrollRestore();
      view.dispatch({
        selection: { anchor: position },
        effects: EditorView.scrollIntoView(position, { y: "center" }),
      });
      view.focus();
    };
    if (dependencies.links?.recordFragment)
      dependencies.links.recordFragment(navigate);
    else navigate();
  }
  const navigator =
    dependencies.links &&
    createPreviewLinkNavigation({
      ...dependencies.links,
      openExternal: (url) => {
        if (links!.isActive()) return dependencies.links!.openExternal(url);
      },
      openLocalFile: (path) => {
        if (links!.isActive()) return dependencies.links!.openLocalFile(path);
      },
      openNote: (noteId, fragment, isCurrent) =>
        dependencies.links!.openNote(
          noteId,
          fragment,
          () => isCurrent() && links!.isActive(),
        ),
      navigateFragment(fragment, isCurrent) {
        if (isCurrent() && links!.isActive()) goToFragment(fragment);
      },
      clearStatus: clearLinkStatus,
      showStatus: showLinkStatus,
      onError: (error) => {
        if (links!.isActive()) onError(error);
      },
    });
  const invalidateLinks = () => {
    linkToken = {};
    navigator?.invalidate();
    clearLinkStatus();
  };
  let pendingHtmlMerge: HtmlTableMergeTicket | undefined;
  let deferredReadOnly = false;
  const codeComposition = createCodeCompositionExtension(onError, () => {
    if (deferredReadOnly) {
      deferredReadOnly = false;
      port.setReadOnly(!session.snapshot().editingEnabled);
    }
  });
  const inputHandoff = createEditorInputHandoff(
    dependencies.inputCoordinator ?? getEditorInputCoordinator(session),
    {
      codeComposition,
      onError,
      focusView(view) {
        if (
          currentMode === "live" &&
          (restoreDocumentTailFocus(view) || focusTableExit(view) ||
            restoreHtmlTableFocus(view) ||
            restoreMarkdownTableFocus(view))
        )
          return;
        view.focus();
      },
      checkpointOwner(view) {
        checkpointInlineFormatInput(view);
        return !pendingInlineFormat(view.state)?.composing;
      },
    },
  );
  const settleCodeComposition = () => {
    if (!codeComposition.settle(view))
      throw new Error("CODE_COMPOSITION_PENDING");
  };
  function htmlTableAction(
    target: HtmlTableTarget,
    action: HtmlTableAction,
  ): HtmlTableActionResult {
    pendingHtmlMerge = undefined;
    if (destroyed) return { kind: "unavailable" };
    if (!codeComposition.settle(view)) return { kind: "unavailable" };
    const result = runHtmlTableAction(view, target, action);
    if (result.kind === "confirmation-required") {
      if (dependencies.confirmMerge?.() === false) return confirmHtmlTableMerge(view, result.ticket);
      pendingHtmlMerge = result.ticket;
    }
    return result;
  }
  function finishHtmlTableMerge(
    ticket: HtmlTableMergeTicket,
    confirmed: boolean,
  ): HtmlTableActionResult {
    const pending = pendingHtmlMerge;
    pendingHtmlMerge = undefined;
    if (destroyed || pending !== ticket) return { kind: "unavailable" };
    if (!codeComposition.settle(view)) return { kind: "unavailable" };
    return confirmed
      ? confirmHtmlTableMerge(view, ticket)
      : { kind: "cancelled" };
  }
  const features = new Compartment();
  const contentDisplay = new Compartment();
  const getContentOptions = () =>
    dependencies.editorDisplay?.get() ?? DEFAULT_EDITOR_DISPLAY;
  const blockDisplay = new Compartment();
  let blockSettings =
    dependencies.editorDisplay?.get() ?? DEFAULT_EDITOR_DISPLAY;
  const codeDisplay = new Compartment();
  let codeOptions = codeDisplayOptions(
    dependencies.editorDisplay?.get() ?? DEFAULT_EDITOR_DISPLAY,
  );
  const sourceDisplay = new Compartment();
  const sourceDisplayExtensions = (mode: "source" | "live") =>
    mode === "source"
      ? sourceAppearance(
          dependencies.editorDisplay?.get() ?? DEFAULT_EDITOR_DISPLAY,
        )
      : [];
  const layoutTheme = new Compartment();
  const tableEditing = createTableKeyboardExtension({
    tableAutoWrap: dependencies.tableAutoWrap,
    preview: dependencies.livePreview ?? { imageUri: () => undefined },
    links,
    onError,
    onCheckbox: runListCheckbox,
  });
  const featureExtensions = (mode: "source" | "live") => [
    EditorView.contentAttributes.of({ "data-paraflow-editor-mode": mode }),
    editorFeatures(
      mode,
      onError,
      dependencies.livePreview,
      dependencies.renderDiagram,
      blockSettings,
    ),
    mode === "live" ? [tableEditing, createDocumentTailExtension()] : [],
    links ? createLinkExtension(links, invalidateLinks, mode === "live") : [],
    mode === "live"
      ? createHtmlTablePresentationExtension({
          onError,
          links,
          structure: { run: htmlTableAction, finish: finishHtmlTableMerge },
        })
      : [],
  ];
  const editability = new Compartment();
  const changeListeners = new Set<(changes: readonly SourceChange[]) => void>();
  const blurListeners = new Set<() => void>();
  let capacityMessage =
    "Edit not applied: the note exceeds the editor memory limit.";
  let capacityNotice: HTMLElement | undefined;
  let transactionRejected = false;
  const clearCapacityNotice = () => {
    capacityNotice?.remove();
    capacityNotice = undefined;
  };
  const showCapacityNotice = () => {
    if (!capacityNotice) {
      capacityNotice = frameDocument.createElement("div");
      capacityNotice.setAttribute("role", "status");
      capacityNotice.setAttribute("data-paraflow-capacity-notice", "true");
      capacityNotice.style.position = "absolute";
      capacityNotice.style.bottom = "8px";
      capacityNotice.style.left = "10px";
      capacityNotice.style.right = "10px";
      capacityNotice.style.boxSizing = "border-box";
      capacityNotice.style.padding = "6px 10px";
      capacityNotice.style.border = "1px solid ButtonBorder";
      capacityNotice.style.borderRadius = "4px";
      capacityNotice.style.backgroundColor =
        "var(--paraflow-background, Canvas)";
      capacityNotice.style.color = "var(--paraflow-foreground, CanvasText)";
      capacityNotice.style.zIndex = "2";
      capacityNotice.style.pointerEvents = "none";
      parent.append(capacityNotice);
    }
    capacityNotice.textContent = capacityMessage;
  };
  const hostL10n = (
    frameDocument.defaultView?.frameElement?.ownerDocument as
      | (Document & {
          l10n?: { formatValue(id: string): Promise<string> };
        })
      | undefined
  )?.l10n;
  if (hostL10n) {
    void hostL10n
      .formatValue(getL10nId("source-view-capacity-exceeded"))
      .then((message) => {
        if (!message) return;
        capacityMessage = message;
        if (capacityNotice) capacityNotice.textContent = message;
      })
      .catch(onError);
  }
  // Initial state filters run before the EditorView is constructed.
  // eslint-disable-next-line prefer-const
  let view: EditorView;
  const doc = Text.of(initial.editorText.split("\n"));
  const metadata = mode === "live" ? documentFrontmatter(doc) : null;
  // Inside closed YAML the first content row is literal, with no Markdown caret projection.
  const metadataStart =
    metadata?.closed && doc.lineAt(metadata.to).number > 2
      ? EditorSelection.cursor(doc.line(2).from, 1)
      : undefined;
  const state = EditorState.create({
    doc,
    selection: metadataStart && EditorSelection.create([metadataStart]),
    extensions: [
      // A visible completion menu owns Tab and Enter before mode-specific editing.
      dependencies.hostExtensions ?? [],
      EditorState.lineSeparator.of(initial.lineSeparator),
      editability.of([
        EditorView.editable.of(initial.editingEnabled),
        EditorState.readOnly.of(!initial.editingEnabled),
      ]),
      createParagraphStateExtension(),
      createHeadingStateExtension(),
      createStructuredListCommonExtension(),
      createCalloutFoldingCommonExtension(),
      createQuoteCommonExtension(),
      createCodeBlockCommonExtension(),
      codeComposition.extension,
      inputHandoff.extension,
      createInlineFormatInputExtension(onError),
      createOrdinaryCompositionHistoryExtension(codeComposition.pending),
      createTableCommonExtension(),
      createHtmlTableCommonExtension(dependencies.htmlTableResources),
      Prec.highest(
        keymap.of([
          {
            any(view, event) {
              const shortcuts = dependencies.shortcuts;
              const active = frameDocument.activeElement;
              if (!shortcuts || !active || !view.dom.contains(active))
                return false;
              const command = matchEditorShortcut(event, shortcuts.bindings());
              if (
                command === undefined ||
                !shortcuts.run(command, event.repeat)
              )
                return false;
              event.stopPropagation();
              return true;
            },
          },
        ]),
      ),
      createTableHistoryExtension(),
      drawSelection(),
      features.of(featureExtensions(mode)),
      contentDisplay.of(editorContentOptions.of(getContentOptions())),
      selectedTextDrag,
      blockDisplay.of(blockDisplayExtension(blockSettings)),
      codeDisplay.of(codeBlockOptions.of(codeOptions)),
      sourceDisplay.of(sourceDisplayExtensions(mode)),
      layoutTheme.of(EditorView.theme({})),
      createCompositionEnterExtension(),
      EditorState.transactionFilter.of((transaction) => {
        if (view && ignoresOwnedTableDOMSelection(view, transaction)) return [];
        if (
          !transaction.docChanged ||
          transaction.annotation(remoteSync) === true
        ) {
          if (transaction.docChanged) clearCapacityNotice();
          return transaction;
        }
        try {
          const prefix = transaction.annotation(codeCompositionPrefix);
          const changes = prefix
            ? prefix.compose(transaction.changes)
            : transaction.changes;
          const identity = transaction.annotation(codeCompositionAccounting);
          if (
            identity &&
            identity.basis.doc.toString() !== session.snapshot().editorText
          )
            throw new Error("CODE_COMPOSITION_PENDING");
          const identical =
            identity &&
            identity.changes.apply(identity.basis.doc).eq(identity.basis.doc) &&
            identity.basis.doc.toString() === session.snapshot().editorText;
          if (!(identical && !session.snapshot().editingEnabled))
            session.assertCanApply(
              sourceChangesFromUpdate({ docChanged: !changes.empty, changes }),
            );
          transactionRejected = false;
          clearCapacityNotice();
          return transaction;
        } catch (error) {
          transactionRejected = true;
          if (
            error !== null &&
            typeof error === "object" &&
            (("name" in error &&
              error.name === "EDITOR_SESSION_CAPACITY_EXCEEDED") ||
              ("message" in error &&
                error.message === "EDITOR_SESSION_CAPACITY_EXCEEDED"))
          ) {
            showCapacityNotice();
          } else {
            clearCapacityNotice();
            try {
              onError(error);
            } catch {
              // Error reporting must not allow a rejected transaction to apply.
            }
          }
          return [];
        }
      }),
      history(),
      editorSearchSelectionScope,
      editorSearchReveal,
      search({
        createPanel: (view) =>
          createEditorSearchPanel(view, onError, !dependencies.shortcuts),
        scrollToMatch: (range) =>
          EditorView.scrollIntoView(range, { y: "center" }),
      }),
      keymap.of([
        ...(dependencies.shortcuts || dependencies.nativeFind
          ? []
          : [
              {
                key: "Ctrl-h",
                run: openEditorReplace,
                scope: "editor search-panel",
              },
            ]),
        ...defaultKeymap,
        ...historyKeymap,
        // The host handles plain Ctrl/Cmd+F. CM can also match Mod-f to a
        // shifted lowercase "f", which belongs to VS Code workspace search.
        ...(dependencies.nativeFind ? [] : searchKeymap.filter(
          ({ run }) => run !== selectSelectionMatches && run !== openSearchPanel,
        )),
      ]),
      // Leave reverse Tab traversal to CodeMirror's explicit tab-focus mode.
      Prec.lowest(
        keymap.of([{ key: "Shift-Tab", run: (view) => view.hasFocus }]),
      ),
      EditorView.lineWrapping,
      EditorView.theme({
        "&": {
          width: "100%",
          height: "100%",
          color: "var(--paraflow-foreground, CanvasText)",
          backgroundColor: "var(--paraflow-background, Canvas)",
          fontSize: "var(--paraflow-font-size, 13px)",
          "--paraflow-focused-selection":
            "color-mix(in srgb, var(--paraflow-foreground, CanvasText) 20%, var(--paraflow-background, Canvas))",
        },
        ".cm-scroller": { overflow: "auto", color: "inherit" },
        ".cm-content": {
          caretColor: "var(--paraflow-foreground, CanvasText)",
          fontFamily: "monospace",
          padding: "8px 10px",
        },
        '.cm-content[data-paraflow-editor-mode="live"]': {
          fontFamily: "var(--paraflow-font-family, monospace)",
        },
        ".cm-cursor, .cm-dropCursor": {
          borderLeftColor: "var(--paraflow-foreground, CanvasText)",
        },
        ".cm-selectionBackground": {
          backgroundColor:
            "color-mix(in srgb, var(--paraflow-foreground, CanvasText) 12%, var(--paraflow-background, Canvas))",
        },
        "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground":
          {
            backgroundColor: "var(--paraflow-focused-selection)",
          },
        ".cm-content .paraflow-table-cell-input[contenteditable=true], .cm-content .paraflow-table-cell-content[contenteditable=true]":
          {
            // drawSelection enforces Highlight on focused editable descendants.
            "&::selection, & *::selection": {
              backgroundColor: "var(--paraflow-focused-selection) !important",
            },
          },
        ".cm-gutters": {
          color: "var(--paraflow-foreground, CanvasText)",
          backgroundColor: "var(--paraflow-background, Canvas)",
          borderRightColor: "ButtonBorder",
        },
      }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) cancelOutlineScroll?.();
        if (update.docChanged || update.selectionSet || update.viewportChanged)
          refreshOutline?.();
        if (
          sourceSelectionBeforeProjection &&
          (update.docChanged ||
            !update.state.selection.eq(
              sourceSelectionBeforeProjection.projected,
            ))
        ) {
          sourceSelectionBeforeProjection = undefined;
        }
        if (pendingHtmlMerge) {
          const ticket = pendingHtmlMerge;
          if (
            update.transactions.some(
              ({ state }) =>
                state.readOnly ||
                state.doc !== ticket.doc ||
                htmlTableContext(state) !== ticket.target.context ||
                state.selection !== ticket.selection ||
                htmlTableFocus(state) !== ticket.focus ||
                htmlTableGridSelection(state) !== ticket.range,
            )
          )
            pendingHtmlMerge = undefined;
        }
        const accountingOnly =
          update.transactions.some((transaction) =>
            transaction.annotation(codeCompositionAccounting),
          ) && update.startState.doc.eq(update.state.doc);
        if ((update.docChanged || update.selectionSet) && !accountingOnly) {
          commandRevision += 1;
        }
        if (
          !update.docChanged ||
          (accountingOnly && !session.snapshot().editingEnabled) ||
          update.transactions.some(
            (transaction) => transaction.annotation(remoteSync) === true,
          )
        ) {
          return;
        }
        for (const tr of update.transactions) {
          if (tr.annotation(listHistoryStep))
            lastListStep = { before: listHistoryLayout(tr.startState), after: listHistoryLayout(tr.state) };
        }
        const changes = sourceChangesFromUpdate(update);
        for (const listener of changeListeners) listener(changes);
      }),
      EditorView.domEventHandlers({
        blur() {
          for (const listener of blurListeners) listener();
        },
      }),
    ],
  });
  view = (dependencies.createView ?? ((config) => new EditorView(config)))({
    parent,
    root: frameDocument,
    state:
      (mode === "live" && !metadataStart) ||
      getContentOptions().hideManagedMetadata
        ? state.update({ selection: state.selection }).state
        : state,
  });
  const unsubscribeSourceDisplay = dependencies.editorDisplay?.subscribe(
    (key) => {
      if (key === "footerStatistics") return;
      view.dispatch({
        effects: [
          contentDisplay.reconfigure(
            editorContentOptions.of(getContentOptions()),
          ),
          ...(currentMode === "source"
            ? [sourceDisplay.reconfigure(sourceDisplayExtensions(currentMode))]
            : []),
        ],
      });
    },
  );
  const unsubscribeBlockDisplay = dependencies.editorDisplay?.subscribe(() => {
    const next = dependencies.editorDisplay!.get();
    const previewChanged =
      next.mathPreview !== blockSettings.mathPreview ||
      next.mermaidPreview !== blockSettings.mermaidPreview;
    if (
      !previewChanged &&
      next.mathSourcePalette === blockSettings.mathSourcePalette &&
      next.math === blockSettings.math &&
      next.calloutStyle === blockSettings.calloutStyle &&
      next.detailsHoverBackground === blockSettings.detailsHoverBackground &&
      next.subscript === blockSettings.subscript &&
      next.superscript === blockSettings.superscript &&
      next.footnoteHideDefinitionMarkers ===
        blockSettings.footnoteHideDefinitionMarkers &&
      next.htmlBlocks === blockSettings.htmlBlocks
    )
      return;
    blockSettings = next;
    view.dispatch({
      effects: [
        blockDisplay.reconfigure(blockDisplayExtension(next)),
        ...(previewChanged && currentMode === "live"
          ? [features.reconfigure(featureExtensions(currentMode))]
          : []),
      ],
    });
  });
  const ownedControlKeydown = (raw: Event) => {
    const shortcuts = dependencies.shortcuts;
    const active = frameDocument.activeElement;
    if (
      !shortcuts ||
      !active ||
      !view.dom.contains(active) ||
      !active.closest(
        ".paraflow-table-block, .paraflow-html-table, .paraflow-table-exit, .paraflow-document-search",
      )
    )
      return;
    const event = raw as KeyboardEvent;
    const command = matchEditorShortcut(event, shortcuts.bindings());
    if (
      !command ||
      ![
        "toggle-reading",
        "toggle-source",
        "save",
        "open-default-app",
        "font-increase",
        "font-decrease",
        "font-reset",
        "find",
        "replace",
        "find-next",
        "find-previous",
        "go-to-line",
      ].includes(command)
    )
      return;
    if (shortcuts.run(command, event.repeat)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  view.dom.addEventListener("keydown", ownedControlKeydown, true);
  const frameWindow = frameDocument.defaultView;
  if (!frameWindow) {
    view.destroy();
    throw new Error("EDITOR_IFRAME_WINDOW_MISSING");
  }
  const hostWindow = frameWindow;
  const captureNumpadNavigation = (event: KeyboardEvent) => {
    if (
      !(event.ctrlKey || event.metaKey) ||
      event.altKey ||
      event.shiftKey ||
      event.isComposing ||
      view.composing ||
      !/^Numpad[1-9]$/.test(event.code) ||
      !/^(End|Home|ArrowLeft|ArrowRight|ArrowUp|ArrowDown|PageUp|PageDown)$/.test(
        event.key,
      ) ||
      frameDocument.activeElement !== view.contentDOM ||
      event.target !== view.contentDOM
    )
      return;
    // Keep numeric keypad navigation inside the editor.
    if (!codeComposition.settle(view)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    checkpointOrdinaryCompositionHistory(view);
    if (runScopeHandlers(view, event, "editor")) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  hostWindow.addEventListener("keydown", captureNumpadNavigation, true);
  const observer = new frameWindow.ResizeObserver(() => view.requestMeasure());
  observer.observe(parent);
  const unsubscribeCodeDisplay = dependencies.editorDisplay?.subscribe(() => {
    const next = codeDisplayOptions(dependencies.editorDisplay!.get());
    if (
      next.wordWrap === codeOptions.wordWrap &&
      next.lineNumbers === codeOptions.lineNumbers &&
      next.languagePosition === codeOptions.languagePosition &&
      next.syntaxPalette === codeOptions.syntaxPalette
    )
      return;
    codeOptions = next;
    view.dispatch({
      effects: codeDisplay.reconfigure(codeBlockOptions.of(next)),
    });
  });
  const resourceLayoutChanged = () => requestScrollRestore?.();
  const cancelScrollRestore = () => {
    pendingScroll = undefined;
    requestScrollRestore = undefined;
  };
  view.dom.addEventListener("load", resourceLayoutChanged, true);
  view.dom.addEventListener("error", resourceLayoutChanged, true);
  const scrollIntentEvents = ["keydown", "pointerdown", "wheel", "touchstart"];
  for (const event of scrollIntentEvents)
    view.dom.addEventListener(event, cancelScrollRestore, true);
  let outlineDoc: Text | undefined;
  let outlineTree: ReturnType<typeof syntaxTree> | undefined;
  let outlineComplete = false;
  let outlineHeadings: readonly EditorOutlineHeading[] = [];
  let outlineCaret: number | undefined;
  let outlinePosition: number | undefined;
  let outlineJump: { position: number; scrollTop: number } | undefined;
  const outlineScroll = createOutlineScroller(view.scrollDOM);
  const editorOutline = createEditorOutlineSource(
    view.scrollDOM,
    (scrolled) => {
      const { state } = view;
      if (outlineDoc !== state.doc || !outlineComplete) {
        // Work in short frames so building an outline for a long note leaves
        // time to draw and handle input.
        const completeTree = ensureSyntaxTree(state, state.doc.length, 10);
        const tree = completeTree ?? syntaxTree(state);
        if (outlineDoc !== state.doc || outlineTree !== tree) {
          if (outlineDoc !== state.doc) outlineJump = undefined;
          outlineDoc = state.doc;
          outlineTree = tree;
          outlineHeadings = listMarkdownHeadings(state.doc, tree);
        }
        outlineComplete = completeTree !== null;
        if (!outlineComplete) editorOutline.refresh();
      }
      const head = state.selection.main.head;
      if (outlineCaret !== head) {
        outlineCaret = head;
        outlinePosition = head;
        outlineJump = undefined;
      } else if (scrolled && view.scrollDOM.clientHeight) {
        const viewport = view.scrollDOM;
        const atBottom =
          viewport.scrollHeight > viewport.clientHeight &&
          viewport.scrollTop + viewport.clientHeight >=
            viewport.scrollHeight - 1;
        const top = viewport.getBoundingClientRect().top;
        if (outlineJump?.scrollTop !== viewport.scrollTop)
          outlineJump = undefined;
        const offset = atBottom
          ? viewport.clientHeight - 1
          : Math.min(viewport.clientHeight - 1, outlineHeadingInset + 1);
        outlinePosition = view.lineBlockAtHeight(
          top - view.documentTop + offset,
        ).from;
      }
      return {
        headings: outlineHeadings,
        position: outlineJump?.position ?? outlinePosition,
        moveEnabled: outlineComplete && !state.readOnly,
      };
    },
    (position) => {
      if (destroyed || outlineDoc !== view.state.doc) return;
      const navigate = () => {
        cancelScrollRestore();
        outlineJump = undefined;
        view.focus();
        const viewport = view.scrollDOM;
        outlineScroll.scrollTo(
          () =>
            viewport.scrollTop +
            view.documentTop +
            view.lineBlockAt(position).top -
            viewport.getBoundingClientRect().top -
            viewport.clientTop,
          () => {
            outlineJump = { position, scrollTop: viewport.scrollTop };
            editorOutline.refresh();
          },
        );
      };
      if (dependencies.links?.recordFragment)
        dependencies.links.recordFragment(navigate);
      else navigate();
    },
    (move) => {
      if (
        destroyed ||
        outlineDoc !== view.state.doc ||
        !outlineComplete ||
        view.state.readOnly ||
        view.composing ||
        !codeComposition.settle(view) ||
        outlineDoc !== view.state.doc
      )
        return;
      const transaction = outlineSectionMove(view.state, outlineTree!, move);
      if (transaction) {
        cancelScrollRestore();
        view.dispatch(transaction);
        view.focus();
      }
    },
    outlineScroll.cancel,
  );
  cancelOutlineScroll = outlineScroll.cancel;
  refreshOutline = editorOutline.refresh;
  let releaseLiveStyle =
    mode === "live" ? retainLiveKatexStyle(frameDocument) : undefined;
  const port: SourceEditorPort = {
    getText: () => documentText(view.state.doc),
    replaceText(text, sourceChanges) {
      if (codeComposition.pending(view)) {
        onError(new Error("CODE_COMPOSITION_PENDING"));
        return;
      }
      view.dispatch({
        effects: sourceChanges
          ? []
          : [
              clearCreatedListBodies.of(null),
              clearListFolds.of(null),
              clearCalloutFolds.of(null),
              clearQuoteBodies.of(null),
              clearQuoteDraft.of(null),
              clearCodeDraft.of(null),
              clearCodeVirtualBodies.of(null),
            ],
        changes: (
          sourceChanges ??
          remoteReplacementChanges(documentText(view.state.doc), text)
        ).map((change) => ({
          from: change.from,
          to: change.to,
          insert: Text.of(change.insert.split("\n")),
        })),
        annotations: [remoteSync.of(true), Transaction.addToHistory.of(false)],
      });
    },
    setReadOnly(readOnly) {
      if (!codeComposition.settle(view)) {
        deferredReadOnly = true;
        return;
      }
      view.dispatch({
        effects: editability.reconfigure([
          EditorView.editable.of(!readOnly),
          EditorState.readOnly.of(readOnly),
        ]),
      });
    },
    onChange(listener) {
      changeListeners.add(listener);
      return () => changeListeners.delete(listener);
    },
    onBlur(listener) {
      blurListeners.add(listener);
      return () => blurListeners.delete(listener);
    },
    destroy() {
      settleCodeComposition();
      unsubscribeCodeDisplay?.();
      unsubscribeSourceDisplay?.();
      unsubscribeBlockDisplay?.();
      view.dom.removeEventListener("keydown", ownedControlKeydown, true);
      hostWindow.removeEventListener("keydown", captureNumpadNavigation, true);
      clearCapacityNotice();
      observer.disconnect();
      cancelScrollRestore();
      editorOutline.stop();
      view.dom.removeEventListener("load", resourceLayoutChanged, true);
      view.dom.removeEventListener("error", resourceLayoutChanged, true);
      for (const event of scrollIntentEvents)
        view.dom.removeEventListener(event, cancelScrollRestore, true);
      changeListeners.clear();
      blurListeners.clear();
      view.destroy();
    },
  };
  const binding = bindSourceEditor(session, port, onError);
  return {
    outline: editorOutline.outline,
    navigateFragment: goToFragment,
    revealSourceRange(target) {
      if (destroyed || view.composing) return;
      cancelScrollRestore();
      outlineScroll.cancel();
      outlineJump = undefined;
      if (typeof target === "number") {
        view.dispatch({ effects: EditorView.scrollIntoView(target, { y: "center" }) });
        return;
      }
      const range = EditorSelection.range(target.anchor, target.head);
      view.dispatch({
        selection: EditorSelection.create([range]),
        effects: EditorView.scrollIntoView(range, { y: "center" }),
        userEvent: "select.search.host",
        annotations: Transaction.addToHistory.of(false),
      });
    },
    async focus(isCurrent) {
      if (!destroyed) await inputHandoff.focus(isCurrent);
    },
    whenInputSettled: () => inputHandoff.whenSettled(),
    prepareToLeave() {
      outlineScroll.cancel();
      view.dispatch({ effects: cancelWikiSourcePointer.of(undefined) });
      invalidateLinks();
      const checkpoint = () => {
        checkpointInlineFormatInput(view);
        view.dispatch({ effects: cancelInlineFormatInput.of(null) });
      };
      const pending = inputHandoff.prepareToLeave();
      // Gecko suppresses iframe promise continuations after its host is removed.
      if (pending) return pending.then(checkpoint);
      checkpoint();
    },
    canEditInlineMarkdown() {
      return (
        !destroyed &&
        !view.state.readOnly &&
        !view.composing &&
        canEditInlineMarkdown(view.state)
      );
    },
    moveCaretToPoint(point) {
      if (destroyed || view.state.readOnly || view.composing) return false;
      const pos = view.posAtCoords(point);
      if (pos === null) return false;
      view.dispatch({
        selection: { anchor: pos },
        userEvent: "select.pointer",
      });
      view.focus();
      return this.canEditInlineMarkdown();
    },
    viewState() {
      const { anchor, head } = view.state.selection.main;
      let scrollAnchor = pendingScroll?.scrollAnchor;
      if (!pendingScroll && view.scrollDOM.clientHeight > 0) {
        const top = view.scrollDOM.getBoundingClientRect().top;
        const documentTop = view.documentTop;
        const blocks = view.viewportLineBlocks;
        // Anchor after a partially visible widget so its remeasurement on
        // mount does not change the source line used for restoration.
        const block =
          blocks.find((block) => block.top >= top - documentTop) ??
          blocks[blocks.length - 1];
        scrollAnchor = {
          position: block.from,
          offset: block.top + documentTop - top,
        };
      }
      return {
        selection: { anchor, head },
        scrollTop: pendingScroll?.scrollTop ?? view.scrollDOM.scrollTop,
        scrollLeft: pendingScroll?.scrollLeft ?? view.scrollDOM.scrollLeft,
        ...(scrollAnchor ? { scrollAnchor } : {}),
      };
    },
    restoreEditingSelection(selection, history) {
      const from = Math.min(selection.anchor, selection.head),
        to = Math.max(selection.anchor, selection.head);
      // The same serialized whitespace can represent different authored gaps.
      // Only reuse layout when both sides match this exact native history step.
      if (history && lastListStep && from === to) {
        const { before, after } = lastListStep;
        const layout = view.state.doc.eq(after.doc) && history.before === documentText(before.doc)
          ? after
          : view.state.doc.eq(before.doc) && history.before === documentText(after.doc)
            ? before : undefined;
        if (layout) {
          view.dispatch({
            effects: layout.effects,
            selection: currentMode === "live" ? layout.selection : selection,
            annotations: Transaction.addToHistory.of(false),
          });
          return;
        }
      }
      if (currentMode === "live") {
        // A Source caret after its sole final LF belongs to the virtual LP row.
        if (from === to && to === view.state.doc.length && documentTail(view.state)?.count === 1 && enterDocumentTail(view)) return;
        const html = htmlTableContext(view.state);
        for (let table = 0; html && table < html.tables.length; table++) {
          const entry = html.tables[table];
          if (entry.kind !== "table") continue;
          const cell = entry.content.grid.anchors.find(({ cell }) => cell.body.from <= from && to <= cell.body.to);
          if (cell && selectHtmlTableCell(view, { context: html, table }, cell.row, cell.column,
            selection.anchor - cell.cell.body.from, selection.head - cell.cell.body.from)) return;
        }
        const model = tableContext(view.state);
        for (let table = 0; model && table < model.tables.length; table++) {
          for (let row = 0; row < model.tables[table].rows.length; row++) {
            const cells = model.tables[table].rows[row].cells;
            for (let column = 0; column < cells.length; column++) {
              const body = cells[column].body;
              if (body && body.from <= from && to <= body.to && selectTableCell(view, { model, table }, row, column,
                selection.anchor - body.from, selection.head - body.from)) return;
            }
          }
        }
      }
      // A history snapshot can turn the same offset into a hidden heading prefix
      // or paragraph gap. Run the Live Preview filters after the document change.
      const recheckCaret = history && currentMode === "live" && from === to;
      const current = view.state.selection;
      if (!recheckCaret && current.ranges.length === 1 &&
          current.main.anchor === selection.anchor && current.main.head === selection.head) return;
      view.dispatch({ selection, annotations: Transaction.addToHistory.of(false) });
    },
    restoreViewState(location) {
      outlineScroll.cancel();
      outlineJump = undefined;
      if (destroyed) return;
      const target = {
        scrollTop: location.scrollTop ?? 0,
        scrollLeft: location.scrollLeft ?? 0,
        ...(location.scrollAnchor
          ? {
              scrollAnchor: {
                position: Math.min(
                  view.state.doc.length,
                  location.scrollAnchor.position,
                ),
                offset: location.scrollAnchor.offset,
              },
            }
          : {}),
      };
      // Capture can run before a hidden destination has measured its viewport.
      pendingScroll = target;
      const limit = view.state.doc.length;
      const selection = location.selection && {
        anchor: Math.min(limit, location.selection.anchor),
        head: Math.min(limit, location.selection.head),
      };
      if (selection || target.scrollAnchor) {
        view.dispatch({
          selection,
          annotations: Transaction.addToHistory.of(false),
          effects: [
            ...(selection
              ? [
                  ...restoreListSelection(view.state, selection),
                  ...restoreQuoteSelection(view.state, selection),
                  ...restoreParagraphSelection(view.state, selection),
                ]
              : []),
            ...(target.scrollAnchor
              ? [
                  EditorView.scrollIntoView(target.scrollAnchor.position, {
                    y: "start",
                    yMargin: 0,
                  }),
                ]
              : []),
          ],
        });
      }
      const restoreOffsets = () => {
        if (target.scrollAnchor) {
          // Offscreen block height estimates can change between presentations.
          const block = view.lineBlockAt(target.scrollAnchor.position);
          view.scrollDOM.scrollTop +=
            block.top +
            view.documentTop -
            view.scrollDOM.getBoundingClientRect().top -
            target.scrollAnchor.offset;
        } else {
          view.scrollDOM.scrollTop = target.scrollTop;
        }
        view.scrollDOM.scrollLeft = target.scrollLeft;
      };
      // Resource loads can extend the scroll range after the viewport is measured.
      requestScrollRestore = () =>
        view.requestMeasure({
          read: () => null,
          write: () => {
            if (pendingScroll !== target) return;
            restoreOffsets();
            view.requestMeasure({
              read: () => null,
              write: () => {
                frameWindow.queueMicrotask(() => {
                  if (destroyed || pendingScroll !== target) return;
                  restoreOffsets();
                  if (
                    Array.from<HTMLImageElement>(
                      view.contentDOM.querySelectorAll("img[src]"),
                    ).some((image) => !image.complete)
                  )
                    return;
                  cancelScrollRestore();
                });
              },
            });
          },
        });
      requestScrollRestore();
    },
    toggleFind() {
      outlineScroll.cancel();
      return !destroyed && !view.composing && toggleEditorFind(view);
    },
    runCommand(command) {
      if (destroyed || view.composing) return false;
      outlineScroll.cancel();
      if (command === "find") return openEditorFind(view);
      if (command === "replace") return openEditorReplace(view);
      if (command === "find-next") return findNext(view);
      if (command === "find-previous") return findPrevious(view);
      if (command === "go-to-line") return gotoLine(view);
      if (command === "select-selection-matches")
        return selectSelectionMatches(view);
      if (view.state.readOnly || !codeComposition.settle(view)) return false;
      const active = frameDocument.activeElement;
      if (active && active !== view.contentDOM && view.dom.contains(active))
        return false;
      const plan = command.startsWith("heading-")
        ? planHeadingLevel(
            view.state,
            Number(command.slice(-1)) as HeadingLevel,
          )
        : planEditorFormatCommand(view.state, command as EditorFormatCommand);
      if (!plan) {
        return (
          [
            "bold",
            "italic",
            "strikethrough",
            "inline-code",
            "highlight",
          ].includes(command) &&
          armInlineFormatInput(view, command as InlineFormatInputMark)
        );
      }
      transactionRejected = false;
      view.dispatch(plan);
      if (transactionRejected) return false;
      view.dispatch({ selection: view.state.selection });
      view.focus();
      return true;
    },
    contextState(point, target) {
      const state = view.state;
      const hit = point
        ? (target && wikiSourcePointerHit(target)?.map.source.from) ?? view.posAtCoords(point, false)
        : state.selection.main.head;
      const position = hit ?? state.selection.main.head;
      const sourceLink = links?.isActive()
        ? sourceLinkAt(links.index(state), position)
        : null;
      const blockFrom = point
        ? target?.closest("[data-code-block]")?.getAttribute("data-code-block")
        : null;
      const code = codeBlockTextAt(
        state,
        hit,
        blockFrom == null ? undefined : Number(blockFrom),
      );
      const callouts = currentMode === "live" ? calloutContext(state) : null;
      const calloutIcon = target?.closest(".paraflow-callout-controls");
      const calloutPosition = calloutIcon
        ? view.posAtDOM(calloutIcon)
        : position;
      const callout = callouts?.callouts.findLastIndex(
        ({ syntax, header }) =>
          header &&
          syntax.from <= calloutPosition &&
          calloutPosition <= syntax.to,
      );
      const card =
        callout === undefined ? undefined : callouts?.callouts[callout];
      const header = card?.header;
      const valid = () =>
        !destroyed && view.state.doc === state.doc && !codeInputComposing(view);
      return {
        composing: codeInputComposing(view),
        editable: !state.readOnly,
        selection: !state.selection.main.empty,
        undo: undoDepth(state) > 0,
        redo: redoDepth(state) > 0,
        prepareEdit() {
          if (!valid() || view.state.readOnly) return false;
          if (
            point &&
            !view.state.selection.ranges.some(
              ({ from, to }) => from <= position && position <= to,
            )
          )
            view.dispatch({ selection: { anchor: position } });
          return true;
        },
        run(command) {
          if (!valid()) return;
          if (command === "select-all") selectAll(view);
          else if (!view.state.readOnly)
            (command === "undo" ? undo : redo)(view);
        },
        ...(sourceLink
          ? {
              link: {
                destination: sourceLink.destination,
                open: () => {
                  if (valid()) links!.openSource(sourceLink);
                },
              },
            }
          : {}),
        code,
        ...(header && !state.readOnly && !sourceLink && code === undefined
          ? {
              calloutType: {
                current: header.rawType,
                change: (type: string) => {
                  if (
                    !valid() ||
                    currentMode !== "live" ||
                    view.state.readOnly ||
                    view.state.selection.ranges.length !== 1
                  )
                    return;
                  if (type) {
                    changeCalloutType(view, callouts!, callout!, type);
                  } else {
                    view.dispatch({
                      selection: { anchor: header.title.from },
                    });
                    const { main, ranges } = view.state.selection;
                    if (
                      !valid() ||
                      ranges.length !== 1 ||
                      !main.empty ||
                      main.head !== header.title.from
                    )
                      return;
                    removeCallout(view, callouts!, callout!);
                  }
                  view.focus();
                },
              },
            }
          : {}),
        ...(card?.header?.fold && calloutFoldRange(card)
          ? {
              callout: {
                folded: calloutFolded(state, card.header.syntax.from),
                toggle: () => {
                  if (valid()) runCalloutFoldToggle(view, callouts!, callout!);
                },
              },
            }
          : {}),
      };
    },
    requestMeasure() {
      if (destroyed) throw new Error("EDITOR_VIEW_DESTROYED");
      // Inherited CSS variables can change text metrics without resizing the editor.
      // A theme change makes CM measure content even when its outer height is fixed.
      view.dispatch({ effects: layoutTheme.reconfigure(EditorView.theme({})) });
      view.requestMeasure();
    },
    htmlTableTarget(tableFrom) {
      if (destroyed || view.state.readOnly || view.composing) return null;
      const context = htmlTableContext(view.state);
      if (!context) return null;
      const table = context.tables.findIndex(
        (entry) => entry.table.syntax.from === tableFrom,
      );
      return table >= 0 && context.tables[table].kind === "table"
        ? { context, table }
        : null;
    },
    htmlTableAction,
    htmlTableCellInput(target, row, column, from, to, text, kind) {
      pendingHtmlMerge = undefined;
      if (destroyed) return { kind: "unavailable" };
      if (!codeComposition.settle(view)) return { kind: "unavailable" };
      return runHtmlTableCellInput(
        view,
        target,
        row,
        column,
        from,
        to,
        text,
        kind,
      );
    },
    finishHtmlTableMerge,
    readingCodeSource() {
      if (destroyed) throw new Error("EDITOR_VIEW_DESTROYED");
      const state = view.state;
      const tree = ensureSyntaxTree(state, state.doc.length, 50);
      if (!tree) throw new Error("EDITOR_READING_SYNTAX_TREE_UNAVAILABLE");
      const excluded = externalSyntaxRanges(state, tree);
      return {
        tree,
        excluded,
        math: markdownMathModel(state, tree),
        model:
          codeHighlightContext(state) ??
          buildCodeBlockModel(state.doc, tree, excluded),
      };
    },
    setMode(nextMode) {
      if (destroyed) throw new Error("EDITOR_VIEW_DESTROYED");
      if (nextMode !== currentMode) {
        outlineScroll.cancel();
        invalidateLinks();
        settleCodeComposition();
        pendingHtmlMerge = undefined;
        const original = view.state.selection;
        const sourceSelection = sourceSelectionBeforeProjection?.original;
        sourceSelectionBeforeProjection = undefined;
        view.dispatch({
          selection: nextMode === "source" ? sourceSelection : undefined,
          // Live can normalize a hidden source caret while the grid retains its selection.
          annotations: htmlTableSelectionSync.of(true),
          effects: [
            cancelInlineFormatInput.of(null),
            features.reconfigure(featureExtensions(nextMode)),
            sourceDisplay.reconfigure(sourceDisplayExtensions(nextMode)),
          ],
        });
        if (nextMode === "live" && !view.state.selection.eq(original)) {
          sourceSelectionBeforeProjection = {
            original,
            projected: view.state.selection,
          };
        }
        releaseLiveStyle?.();
        releaseLiveStyle =
          nextMode === "live" ? retainLiveKatexStyle(frameDocument) : undefined;
        currentMode = nextMode;
      }
      view.requestMeasure();
    },
    selection() {
      const { from, to } = view.state.selection.main;
      return { from, to, text: view.state.sliceDoc(from, to) };
    },
    revision() {
      return commandRevision;
    },
    insertTable() {
      if (destroyed) return false;
      if (!codeComposition.settle(view)) return false;
      const current = tableFocus(view.state);
      if (
        current &&
        markdownTableCellView(
          view,
          tableContext(view.state)!.tables.findIndex(
            (table) => table.syntax.from === current.tableFrom,
          ),
          current.row,
          current.column,
        )?.composing
      )
        return false;
      if (!runTableCreation(view)) return false;
      const focus = tableFocus(view.state)!;
      if (currentMode === "live")
        focusMarkdownTable(
          view,
          tableContext(view.state)!.tables.findIndex(
            (table) => table.syntax.from === focus.tableFrom,
          ),
          0,
          0,
          0,
          0,
        );
      else view.focus();
      return true;
    },
    applyEdit(edit, expectedRevision) {
      if (
        destroyed ||
        view.state.facet(EditorState.readOnly) ||
        commandRevision !== expectedRevision
      ) {
        return false;
      }
      if (!codeComposition.settle(view)) return false;
      transactionRejected = false;
      view.dispatch({
        changes: edit,
        selection: { anchor: edit.from + edit.insert.length },
      });
      if (transactionRejected) return false;
      view.focus();
      return true;
    },
    destroy() {
      if (destroyed) return;
      settleCodeComposition();
      inputHandoff.destroy();
      navigator?.destroy();
      linkStatus?.remove();
      pendingHtmlMerge = undefined;
      destroyed = true;
      binding.destroy();
      releaseLiveStyle?.();
    },
  };
}

export function mountCodeMirrorSourceView(
  frameDocument: Document,
  parent: HTMLElement,
  session: EditorSession,
  onError: (error: unknown) => void,
  dependencies?: CodeMirrorSourceViewDependencies,
): CodeMirrorViewBinding {
  return mountCodeMirrorView(
    "source",
    frameDocument,
    parent,
    session,
    onError,
    dependencies,
  );
}
