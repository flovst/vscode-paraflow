const appearances = {
  note: { kind: "note", color: "light-dark(#086ddd, #78acff)", icon: "note" },
  info: { kind: "info", color: "light-dark(#086ddd, #78acff)", icon: "info" },
  tip: { kind: "tip", color: "#00bfbc", icon: "tip" },
  warning: {
    kind: "warning",
    color: "light-dark(#ec7500, #ffa44d)",
    icon: "warning",
  },
  important: { kind: "important", color: "#9470db", icon: "important" },
  caution: { kind: "caution", color: "#df5353", icon: "caution" },
  custom: {
    kind: "custom",
    color: "var(--paraflow-foreground, CanvasText)",
    icon: "note",
  },
} as const;

export function calloutAppearance(
  rawType: string,
): (typeof appearances)[keyof typeof appearances] {
  const type = rawType.toLowerCase();
  switch (type) {
    case "note":
    case "info":
    case "tip":
    case "warning":
    case "important":
    case "caution":
      return appearances[type];
    default:
      return appearances.custom;
  }
}

const paths = {
  note: "M4 16 15.5 4.5a2.8 2.8 0 0 1 4 4L8 20l-5 1Z m10-10 4 4",
  info: "M12 10v7 M12 7h.01",
  tip: "M12 2c1 5 6.5 7 6.5 12.5A6.5 6.5 0 1 1 7 10.4c0 2.1 1.3 3.5 3 3.5 3.7 0 1.4-5.8 2-11.9Z",
  warning: "M12 3 22 21H2Z M12 9v5 M12 17h.01",
  important: "M12 3 21 12 12 21 3 12Z M12 7v6 M12 16h.01",
  caution: "M8 2h8l6 6v8l-6 6H8l-6-6V8Z M12 7v6 M12 17h.01",
} as const;

export function createCalloutIcon(
  document: Document,
  rawType: string,
): SVGSVGElement {
  const appearance = calloutAppearance(rawType);
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg") as unknown as SVGSVGElement;
  svg.setAttribute("class", "paraflow-callout-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  if (appearance.icon === "info") {
    const circle = document.createElementNS(ns, "circle");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "9");
    svg.append(circle);
  }
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", paths[appearance.icon]);
  svg.append(path);
  return svg;
}
export const CALLOUT_RAIL_WIDTH = "4px";
export const calloutFillColor = (color: string): string =>
  `color-mix(in srgb, ${color} 10%, transparent)`;
export const CALLOUT_BLOCK_PADDING = "var(--paraflow-callout-block-padding, calc(.75 * var(--paraflow-body-size, 1em)))";
export const CALLOUT_TITLE_GAP = ".5em";
export const CALLOUT_TITLE_LINE_HEIGHT = "1.3";
export const CALLOUT_ICON_GAP = ".375em";
