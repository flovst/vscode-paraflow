import type { ContainerAncestor } from "./containerSource";
import {
  CALLOUT_RAIL_WIDTH,
  calloutAppearance,
  calloutFillColor,
} from "./features/callout/appearance";
import {
  calloutForQuote,
  type CalloutSourceIndex,
} from "./features/callout/sourceModel";
import type { ListItem, ListModel } from "./features/structuredList/model";
import { EDITOR_TYPOGRAPHY } from "./themes/appearance";

export function listBodySlot(model: ListModel, item: ListItem): string {
  const group = model.groups[item.group];
  const numberWidth =
    item.renderedValue === null
      ? null
      : String(model.items[group.items.at(-1)!].renderedValue!).length + 1;
  const markerWidth =
    numberWidth === null
      ? item.prefix.kind === "task"
        ? "0px"
        : "1em"
      : `${numberWidth}ch`;
  // Unordered task checkboxes are 1em wide, the same marker slot as bullets.
  // Keep the extra quarter-em gap only when a task also has an ordered label.
  const taskWidth = item.prefix.kind === "task"
    ? numberWidth === null ? "1em + " : "1.25em + "
    : "";
  return `calc(${markerWidth} + ${taskWidth}.5em)`;
}

/** Display contributions follow the same outer-to-inner order as source prefixes. */
export function containerPresentation(
  model: ListModel | null,
  path: readonly ContainerAncestor[],
  callouts: CalloutSourceIndex | null = null,
) {
  const offsets: string[] = [];
  const images: string[] = [];
  const sizes: string[] = [];
  const filledImages: string[] = [];
  const filledSizes: string[] = [];
  const markerOffsets = new Map<number, string>();
  const quoteOffsets = new Map<number, string>();
  const widths: string[] = [];
  const offset = () =>
    `calc(2px${widths.map((width) => ` + ${width}`).join("")})`;
  path.forEach((part, index) => {
    if (part.kind === "quote") {
      const type =
        callouts &&
        calloutForQuote(callouts, part.syntax.from)?.header?.rawType;
      const color = type
        ? calloutAppearance(type).color
        : "var(--paraflow-quote-rail, color-mix(in srgb, currentColor 25%, transparent))";
      quoteOffsets.set(part.syntax.from, offset());
      offsets.push(`${offset()} 0`);
      images.push(`linear-gradient(${color}, ${color})`);
      sizes.push(
        `${CALLOUT_RAIL_WIDTH} 100%`,
      );
      const fill = type ? calloutFillColor(color) : color;
      filledImages.unshift(`linear-gradient(${fill}, ${fill})`);
      filledSizes.unshift(
        type ? `calc(100% - (${offset()})) 100%` : sizes.at(-1)!,
      );
      widths.push(
        type ? EDITOR_TYPOGRAPHY.calloutIndent : EDITOR_TYPOGRAPHY.quoteIndent,
      );
      return;
    }
    if (!model) return;
    let low = 0,
      high = model.items.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (model.items[middle].syntax.from < part.syntax.from) low = middle + 1;
      else high = middle;
    }
    const item = model.items[low];
    markerOffsets.set(part.syntax.from, offset());
    const next = path[index + 1];
    const inline =
      next?.kind === "list" &&
      model.source.lineAt(next.syntax.from).from ===
        model.source.lineAt(part.syntax.from).from;
    widths.push(
      next?.kind === "list" && !inline
        ? EDITOR_TYPOGRAPHY.listIndent
        : listBodySlot(model, item),
    );
  });
  return {
    markerOffsets,
    quoteOffsets,
    contentOffset: offset(),
    railStyle: `--paraflow-container-rail-offsets:${offsets.join(",")};--paraflow-container-rail-images:${images.join(",")};--paraflow-container-rail-sizes:${sizes.join(",")};--paraflow-container-fill-images:${filledImages.join(",")};--paraflow-container-fill-offsets:${[...offsets].reverse().join(",")};--paraflow-container-fill-sizes:${filledSizes.join(",")}`,
    style: `--paraflow-container-padding:${offset()};--paraflow-quote-rail-offsets:${offsets.join(",")};--paraflow-quote-rail-images:${offsets.map(() => "linear-gradient(var(--paraflow-quote-rail, currentColor), var(--paraflow-quote-rail, currentColor))").join(",")};--paraflow-quote-width:${CALLOUT_RAIL_WIDTH}`,
  };
}
