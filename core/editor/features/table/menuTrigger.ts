import { tableLabel } from "./labels";

const icons = {
  size: "M3 3h14v14H3z M3 8h14 M3 12h14 M8 3v14 M12 3v14",
  left: "M3 4h14 M3 8h8 M3 12h14 M3 16h8",
  center: "M3 4h14 M6 8h8 M3 12h14 M6 16h8",
  right: "M3 4h14 M9 8h8 M3 12h14 M9 16h8",
  top: "M3 4h14 M5 8h10 M5 12h10 M5 16h10 M10 8v8",
  middle: "M3 10h14 M5 4h10 M5 7h10 M5 13h10 M5 16h10",
  bottom: "M3 16h14 M5 4h10 M5 8h10 M5 12h10 M10 4v8",
  delete: "M4 6h12 M8 6V4h4v2 M6 6l1 10h6l1-10 M9 9v4 M11 9v4",
} as const;

type TableToolbarIcon = keyof typeof icons | "more";

type Panel = "more" | "size" | "source";
type MenuPoint = { x: number; y: number };

function tableToolbarIcon(document: Document, name: TableToolbarIcon): Element {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  if (name === "more") {
    for (const x of [4, 10, 16]) {
      const dot = document.createElementNS(svg.namespaceURI!, "circle");
      dot.setAttribute("cx", String(x));
      dot.setAttribute("cy", "10");
      dot.setAttribute("r", "1.75");
      dot.setAttribute("fill", "currentColor");
      dot.setAttribute("stroke", "none");
      svg.append(dot);
    }
  } else {
    const path = document.createElementNS(svg.namespaceURI!, "path");
    path.setAttribute("d", icons[name]);
    svg.append(path);
  }
  return svg;
}

export function addTableMenu(
  menu: HTMLDetailsElement,
  sourceLabel: string,
  options?: {
    owner: HTMLElement;
    anchor: () => HTMLElement;
    onToggle?: () => void;
    onPanelChange?: () => void;
  },
) {
  const document = menu.ownerDocument!;
  const bar = document.createElement("div");
  bar.className = "paraflow-table-toolbar";
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", tableLabel(document, "Table toolbar"));
  bar.contentEditable = "false";
  const leading = document.createElement("div");
  leading.className = "paraflow-table-toolbar-group";
  const trailing = leading.cloneNode() as HTMLDivElement;
  bar.append(leading, trailing);
  trailing.append(menu);
  const summary = document.createElement("summary");
  summary.className = "paraflow-table-menu-trigger";
  const moreLabel = tableLabel(document, "More table actions");
  summary.setAttribute("aria-label", moreLabel);
  summary.setAttribute("aria-haspopup", "true");
  summary.dataset.tablePanelButton = "";
  summary.title = moreLabel;
  summary.append(tableToolbarIcon(document, "more"));
  const panel = document.createElement("div");
  panel.className = "paraflow-table-menu-panel";
  menu.append(summary, panel);
  const window = document.defaultView!;
  const owner = options?.owner ?? bar;
  const panels = new Map<Panel, HTMLElement>();
  let anchor: HTMLElement = summary;
  let activePanel: Panel = "more";
  let point: MenuPoint | undefined;
  let focused = false;
  let tracking = false;
  let observedAnchor: HTMLElement | undefined;
  let lastPanel: Panel | null = null;
  function part(kind: Panel) {
    const container = document.createElement("div");
    container.dataset.tablePanel = kind;
    container.hidden = kind !== activePanel;
    panels.set(kind, container);
    panel.append(container);
    return container;
  }
  function setPanel(
    kind: Panel,
    control: HTMLElement,
    force: boolean,
    at?: MenuPoint,
  ) {
    if (menu.open) options?.onPanelChange?.();
    if (!force && activePanel === kind && menu.open) {
      menu.open = false;
    } else {
      activePanel = kind;
      anchor = control;
      point = at;
      for (const [name, container] of panels) container.hidden = name !== kind;
      menu.open = true;
    }
    toggle();
  }
  function select(kind: Panel, control: HTMLElement) {
    setPanel(kind, control, false);
  }
  function openAt(kind: Panel, control: HTMLElement, at?: MenuPoint) {
    setPanel(kind, control, true, at);
    const first = panels
      .get(kind)
      ?.querySelector<HTMLElement>(
        "button:not(:disabled), input:not(:disabled), select:not(:disabled)",
      );
    (first ?? panel).focus({ preventScroll: true });
  }
  function button(
    group: HTMLElement,
    label: string,
    icon?: TableToolbarIcon,
  ): HTMLButtonElement {
    const control = document.createElement("button");
    control.type = "button";
    const translatedLabel = tableLabel(document, label);
    control.title = translatedLabel;
    control.setAttribute("aria-label", translatedLabel);
    control.append(icon ? tableToolbarIcon(document, icon) : translatedLabel);
    group.append(control);
    return control;
  }
  function alignments(label = "Table alignment") {
    const group = document.createElement("div");
    group.className =
      "paraflow-table-toolbar-group paraflow-table-toolbar-align";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", tableLabel(document, label));
    leading.append(group);
    return group;
  }
  const source = button(trailing, sourceLabel);
  const formatName = `${tableLabel(document, "Table source format")} · ${sourceLabel}`;
  source.setAttribute("aria-label", formatName);
  source.title = formatName;
  source.className = "paraflow-table-toolbar-source";
  source.dataset.tablePanelButton = "";
  trailing.prepend(source);
  source.setAttribute("aria-haspopup", "menu");
  source.setAttribute("aria-expanded", "false");
  source.addEventListener("click", () => select("source", source));
  panel.tabIndex = -1;
  const observer = new window.ResizeObserver(position);
  function viewport() {
    const rect = owner.closest(".cm-scroller")?.getBoundingClientRect();
    const scrollBox = rect?.width && rect.height ? rect : null;
    return {
      left: Math.max(0, scrollBox?.left ?? 0),
      right: Math.min(window.innerWidth, scrollBox?.right ?? window.innerWidth),
      top: Math.max(0, scrollBox?.top ?? 0),
      bottom: Math.min(
        window.innerHeight,
        scrollBox?.bottom ?? window.innerHeight,
      ),
    };
  }
  function toolbarZoom() {
    let scale = 1;
    for (
      let element: Element | null = bar;
      element;
      element = element.parentElement
    )
      scale *=
        Number(window.getComputedStyle(element)?.getPropertyValue("zoom")) || 1;
    return scale;
  }
  function placeToolbar(clip: ReturnType<typeof viewport>, scale: number) {
    const box = (
      options?.anchor() ?? bar.parentElement
    )?.getBoundingClientRect();
    if (!box?.width || !box.height) return false;
    const ownerBox = options ? owner.getBoundingClientRect() : box;
    const left = Math.max(box.left, ownerBox.left, clip.left);
    const right = Math.min(box.right, ownerBox.right, clip.right);
    const visible =
      right > left && box.bottom > clip.top && box.top < clip.bottom;
    if (!visible) {
      bar.removeAttribute("data-table-toolbar-visible");
      return true;
    }
    const width = `${(right - left) / scale}px`;
    bar.style.inlineSize = width;
    bar.style.setProperty("--paraflow-table-toolbar-width", width);
    const { height } = bar.getBoundingClientRect();
    const top = box.top - height;
    bar.toggleAttribute("data-table-toolbar-visible", top >= clip.top);
    bar.style.left = `${left / scale}px`;
    bar.style.top = `${top / scale}px`;
    return true;
  }
  function position() {
    const table = options?.anchor();
    if (tracking && table && table !== observedAnchor) {
      if (observedAnchor) observer.unobserve(observedAnchor);
      observer.observe(table);
      observedAnchor = table;
    }
    const clip = viewport(),
      scale = toolbarZoom();
    const laidOut = placeToolbar(clip, scale);
    if (!menu.open) return laidOut;
    panel.style.maxInlineSize = `min(calc(100vw - 8px), ${Math.max(0, clip.right - clip.left - 8) / scale}px)`;
    const box = anchor.getBoundingClientRect();
    const { width } = panel.getBoundingClientRect();
    const down = Math.max(clip.top, point?.y ?? box.bottom);
    const up = Math.min(clip.bottom, point?.y ?? box.top);
    const spaceBelow = clip.bottom - down - 8;
    const spaceAbove = up - clip.top - 8;
    const above =
      spaceBelow < panel.scrollHeight * scale && spaceAbove > spaceBelow;
    panel.style.maxBlockSize = `min(25em, ${Math.max(0, above ? spaceAbove : spaceBelow) / scale}px)`;
    const start =
      point?.x ?? (activePanel === "size" ? box.left : box.right - width);
    panel.style.left = `${Math.max(clip.left + 4, Math.min(start, clip.right - width - 4)) / scale}px`;
    panel.style.top = above ? "auto" : `${(down + 4) / scale}px`;
    panel.style.bottom = above
      ? `${(window.innerHeight - up + 4) / scale}px`
      : "auto";
    return laidOut;
  }
  function scroll(event: Event) {
    if (!event.composedPath().includes(panel)) position();
  }
  function stopTracking() {
    tracking = false;
    window.removeEventListener("scroll", scroll, true);
    window.removeEventListener("resize", position);
    observer.disconnect();
    observedAnchor = undefined;
    bar.removeAttribute("data-table-toolbar-visible");
  }
  function outside(event: PointerEvent) {
    if (!event.composedPath().includes(bar)) close();
  }
  function close() {
    if (!menu.open) return;
    menu.open = false;
    toggle();
  }
  function track() {
    if (!focused && !menu.open) {
      if (tracking) stopTracking();
      return;
    }
    if (tracking) {
      position();
      return;
    }
    if (!position()) return;
    tracking = true;
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", position);
    observer.observe(owner);
    const scroller = owner.closest(".cm-scroller");
    if (scroller) observer.observe(scroller);
    const table = options?.anchor();
    if (table) observer.observe(table);
    observedAnchor = table;
  }
  function focusin() {
    focused = true;
    track();
  }
  function focusout(event: FocusEvent) {
    const next = event.relatedTarget as Node | null;
    if (next && owner.contains(next)) return;
    focused = false;
    close();
    track();
  }
  function toggle() {
    for (const control of bar.querySelectorAll("[data-table-panel-button]"))
      control.setAttribute(
        "aria-expanded",
        String(menu.open && control === anchor),
      );
    if (menu.open) document.addEventListener("pointerdown", outside, true);
    else document.removeEventListener("pointerdown", outside, true);
    const currentPanel = menu.open ? activePanel : null;
    if (currentPanel !== lastPanel) {
      lastPanel = currentPanel;
      options?.onToggle?.();
    }
    track();
  }
  function activate(event: MouseEvent) {
    if (event.defaultPrevented) return;
    event.preventDefault();
    select("more", summary);
  }
  summary.addEventListener("click", activate);
  menu.addEventListener("toggle", toggle);
  owner.addEventListener("focusin", focusin);
  owner.addEventListener("focusout", focusout);
  return {
    bar,
    button,
    leading,
    trailing,
    alignments,
    part,
    panel,
    source,
    select,
    openAt,
    close,
    position,
    summary,
    destroy() {
      summary.removeEventListener("click", activate);
      menu.removeEventListener("toggle", toggle);
      owner.removeEventListener("focusin", focusin);
      owner.removeEventListener("focusout", focusout);
      document.removeEventListener("pointerdown", outside, true);
      stopTracking();
    },
  };
}
