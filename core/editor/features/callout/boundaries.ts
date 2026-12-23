import type { EditorState } from "@codemirror/state";
import { createContainerSource } from "../../containerSource";
import type { MarkdownNode } from "../../markdownContext";
import { headingState } from "../heading/projection";
import { imageContext } from "../image/context";
import { paragraphCreatedBodies, paragraphRunState } from "../paragraph";
import { quoteContext } from "../quote/context";
import { listContext } from "../structuredList/context";
import { listFoldAnchors, listFoldRange } from "../structuredList/folding";
import { calloutContext } from "./context";
import {
  calloutFolded,
  calloutFoldRange,
  calloutHiddenRanges,
} from "./folding";
import type { CalloutRange, CalloutSourceIndex } from "./sourceModel";

interface Boundary {
  readonly span: CalloutRange;
  readonly editable: CalloutRange | null;
}

function ownerNode(
  index: CalloutSourceIndex,
  headerFrom: number,
): MarkdownNode | null {
  const owner = index.callouts.find(
    (owner) => owner.header?.syntax.from === headerFrom,
  );
  if (!owner) return null;
  for (
    let node: MarkdownNode | null = index.tree.resolveInner(headerFrom, 1);
    node;
    node = node.parent
  )
    if (node.name === "Blockquote" && node.from === owner.syntax.from)
      return node;
  return null;
}

function listRanges(state: EditorState) {
  const lists = listContext(state);
  return lists
    ? listFoldAnchors(state).flatMap((anchor) => {
        const range = listFoldRange(lists.model, anchor);
        return range ? [range] : [];
      })
    : [];
}

export function calloutBoundaryVisible(
  state: EditorState,
  headerFrom: number,
): boolean {
  const index = calloutContext(state);
  const owner = index?.callouts.find(
    (owner) => owner.header?.syntax.from === headerFrom,
  );
  if (!owner) return false;
  return ![...calloutHiddenRanges(state), ...listRanges(state)].some(
    (range) =>
      range.from < owner.headerLine.from && owner.headerLine.from <= range.to,
  );
}

export function adjacentCalloutBoundary(
  state: EditorState,
  headerFrom: number,
  direction: -1 | 1,
): Boundary | undefined | null {
  const index = calloutContext(state);
  if (!index || !calloutBoundaryVisible(state, headerFrom)) return null;
  const owner = ownerNode(index, headerFrom);
  if (!owner) return null;
  const lists = listContext(state);
  const quotes = quoteContext(state);
  const foldedLists = listRanges(state);
  const hidden = [...calloutHiddenRanges(state), ...foldedLists];
  const isHidden = (position: number) =>
    hidden.some((range) => range.from < position && position <= range.to);
  const step = (node: MarkdownNode) =>
    direction > 0 ? node.nextSibling : node.prevSibling;
  const first = (node: MarkdownNode) =>
    direction > 0 ? node.firstChild : node.lastChild;
  const boundary = (
    span: CalloutRange,
    editable: CalloutRange | null,
  ): Boundary => ({ span, editable });
  const descend = (node: MarkdownNode): Boundary | undefined => {
    if (isHidden(node.from)) return undefined;
    if (/^(?:QuoteMark|ListMark|TaskMarker)$/.test(node.name)) return undefined;
    const callout =
      node.name === "Blockquote" &&
      index.callouts.find((owner) => owner.syntax.from === node.from);
    if (callout) {
      if (!callout.header) return boundary(node, null);
      if (
        direction > 0 ||
        (calloutFolded(state, callout.header.syntax.from) &&
          calloutFoldRange(callout))
      )
        return boundary(callout.headerLine, callout.header.title);
    }
    if (
      /^(?:Blockquote|BulletList|OrderedList|ListItem|Task)$/.test(node.name)
    ) {
      for (let child = first(node); child; child = step(child)) {
        const found = descend(child);
        if (found) return found;
      }
      let empty: Boundary | undefined;
      const admit = (span: CalloutRange, editable: CalloutRange) => {
        if (
          node.from <= editable.from &&
          editable.to <= node.to &&
          !isHidden(editable.from) &&
          (!empty || direction * (span.from - empty.span.from) < 0)
        )
          empty = boundary(span, editable);
      };
      for (const row of lists?.rows ?? []) admit(row.line, row.body);
      for (const row of quotes?.rows ?? [])
        admit(row.line, { from: row.bodyFrom, to: row.line.to });
      return empty ?? boundary(node, null);
    }
    const heading = state
      .field(headingState, false)
      ?.headings.find((heading) => heading.from === node.from);
    if (heading) {
      const line =
        direction > 0
          ? heading.lines[0]
          : heading.lines[heading.lines.length - 1];
      return boundary(line, { from: line.contentFrom, to: line.to });
    }
    if (
      node.name !== "Paragraph" ||
      imageContext(state)?.images.some(
        (image) => image.block.from <= node.from && node.to <= image.block.to,
      )
    )
      return boundary(node, null);
    const start = state.doc.lineAt(node.from).number;
    const end = state.doc.lineAt(node.to).number;
    const raw = index.callouts.some(
      (owner) =>
        owner.header &&
        owner.syntax.from <= node.from &&
        node.to <= owner.syntax.to,
    );
    for (
      let number = direction > 0 ? start : end;
      start <= number && number <= end;
      number += direction
    ) {
      const line = state.doc.line(number);
      if (isHidden(line.from)) continue;
      const header = index.callouts.find(
        (owner) => owner.headerLine.from === line.from,
      )?.header;
      if (header) return boundary(line, header.title);
      const list = lists?.rows.find((row) => row.line.from === line.from);
      const quote = quotes?.rows.find((row) => row.line.from === line.from);
      const from = raw
        ? createContainerSource(state.doc, index.tree, line.to).bodyLine(
            node,
            number,
          ).from
        : (list?.body.from ??
          quote?.bodyFrom ??
          (node.parent?.name === "Document"
            ? Math.max(node.from, line.from)
            : null));
      return boundary(
        line,
        from === null ? null : { from, to: Math.min(node.to, line.to) },
      );
    }
    return undefined;
  };
  let found: Boundary | undefined;
  search: for (
    let current: MarkdownNode | null = owner;
    current?.parent;
    current = current.parent
  ) {
    for (let sibling = step(current); sibling; sibling = step(sibling)) {
      found = descend(sibling);
      if (found) break search;
    }
  }
  const anchors = state.field(paragraphRunState, false)
    ? paragraphCreatedBodies(state)
    : [];
  const gapFrom = direction > 0 ? owner.to : (found?.span.to ?? 0);
  const gapTo =
    direction > 0 ? (found?.span.from ?? state.doc.length) : owner.from;
  const explicit = anchors
    .filter(
      (anchor) => gapFrom <= anchor && anchor <= gapTo && !isHidden(anchor),
    )
    .sort((a, b) => direction * (a - b))[0];
  return explicit === undefined
    ? found
    : boundary(
        { from: explicit, to: explicit },
        { from: explicit, to: explicit },
      );
}

export function calloutBoundaryTarget(
  state: EditorState,
  headerFrom: number,
  direction: -1 | 1,
): CalloutRange | null {
  return adjacentCalloutBoundary(state, headerFrom, direction)?.editable ?? null;
}

export function calloutBoundaryIsEdge(
  state: EditorState,
  headerFrom: number,
  direction: -1 | 1,
): boolean {
  return adjacentCalloutBoundary(state, headerFrom, direction) === undefined;
}
