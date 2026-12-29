import * as vscode from 'vscode';
import type { ViewPosition } from '../shared/modes';
import { documentSource } from './document-source';

const proposal = 'customTextEditorNavigation';

// A provider with the proposal member is rejected at registration on a stable host.
// Keep the regular provider and the shipped manifest independent of the proposal.
export function registerEditor(context: vscode.ExtensionContext, type: string, provider: vscode.CustomTextEditorProvider,
    create: (document: vscode.TextDocument, panel: vscode.WebviewPanel) => SourceNavigation,
    options: Parameters<typeof vscode.window.registerCustomEditorProvider>[2]) {
  const register = (value: vscode.CustomTextEditorProvider) => vscode.window.registerCustomEditorProvider(type, value, options);
  if (context.extension.packageJSON.enabledApiProposals?.includes(proposal)) {
    const navigable = {
      resolveCustomTextEditor: provider.resolveCustomTextEditor.bind(provider),
      resolveCustomTextEditorNavigation: create,
    };
    try { return register(navigable); }
    catch (error) {
      if (!String(error).includes('CANNOT use API proposal: ' + proposal)) throw error;
    }
  }
  return register(provider);
}

// VS Code uses UTF-16 line/column pairs, the editor uses UTF-16 offsets after LF normalization.
function offset(document: vscode.TextDocument, position: vscode.Position) {
  return document.offsetAt(position) - (document.eol === vscode.EndOfLine.CRLF ? position.line : 0);
}

export function sourceSelection(document: vscode.TextDocument, selection: vscode.Selection) {
  return { anchor: offset(document, selection.anchor), head: offset(document, selection.active) };
}

type SavedView = { version: number; view: ViewPosition };
type Target = { selection: ViewPosition['selection'] } | { preview: number } | { view: ViewPosition };

export class SourceNavigation implements vscode.Disposable {
  private readonly change = new vscode.EventEmitter<vscode.Selection | undefined>();
  readonly onDidChangeSelection = this.change.event;
  private saved?: SavedView;
  private pending?: () => void;
  private current?: vscode.Selection;

  constructor(private document: vscode.TextDocument, private webview: Pick<vscode.Webview, 'postMessage'>,
      private state: { mounted: boolean; view?: ViewPosition }) {
    this.update(state.view);
  }

  get selection() { return this.current; }

  update(view?: ViewPosition) {
    this.saved = view && { version: this.document.version, view };
    let next: vscode.Selection | undefined;
    if (view) {
      const source = documentSource(this.document);
      const a = source.positionAt(view.selection.anchor), b = source.positionAt(view.selection.head);
      next = new vscode.Selection(a.line, a.character, b.line, b.character);
    }
    if (next ? this.current?.isEqual(next) : !this.current) return;
    this.current = next;
    this.change.fire(next);
  }

  revealRange(range: vscode.Range, options: { selection?: vscode.Selection; preserveFocus?: boolean }, token: vscode.CancellationToken) {
    if (token.isCancellationRequested) return;
    const target = options.selection ?? range;
    if (!this.document.validateRange(target).isEqual(target)) return;
    this.send(options.selection ? { selection: sourceSelection(this.document, options.selection) }
      : { preview: offset(this.document, range.start) }, token, options.preserveFocus);
  }

  captureViewState() { return this.saved; }
  restoreViewState(saved: SavedView | undefined, token: vscode.CancellationToken) {
    if (saved?.version === this.document.version && !token.isCancellationRequested) this.send({ view: saved.view }, token, true);
  }

  private send(target: Target, token: vscode.CancellationToken, preserveFocus = false) {
    const version = this.document.version;
    const post = () => {
      if (!token.isCancellationRequested && version === this.document.version)
        void this.webview.postMessage({ type: 'navigateSource', version, ...target, preserveFocus });
    };
    if (this.state.mounted) post();
    else this.pending = post;
  }

  mounted() {
    const post = this.pending;
    this.pending = undefined;
    post?.();
    return !!post;
  }

  dispose() { this.pending = undefined; this.change.dispose(); }
}
