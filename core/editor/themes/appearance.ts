import {
  isCustomEditorThemeId,
  isEditorBaseThemeId,
  validateEditorThemeOverrides,
  type CustomEditorTheme,
  type EditorThemeId,
  type EditorThemeLibrary,
  type EditorThemeOverrides,
} from "./library";
import { documentThemeAccent } from "./documentThemes";

export const EDITOR_COMPARISON_THEME = "github";

export type EditorAppearanceAdjustments = Pick<
  EditorThemeOverrides,
  | "accentColor"
  | "fontFamily"
  | "fontWeight"
  | "width"
  | "lineHeight"
  | "marker"
  | "metadataPadding"
> & {
  accentSource?: "host";
  metadataGap?: number;
};

export interface EditorAppearance {
  theme: EditorThemeId;
  fontSize: number;
  adjustments?: EditorAppearanceAdjustments;
}

export interface EditorAppearancePreference {
  get(): EditorAppearance;
  set(value: EditorAppearance): Promise<void>;
  subscribe(listener: () => void): () => void;
  resolveTheme?(id: EditorThemeId): CustomEditorTheme | undefined;
}

export function editorAppearanceForComparison(
  preference: EditorAppearancePreference,
): EditorAppearancePreference {
  return {
    ...preference,
    get: () => ({ ...preference.get(), theme: EDITOR_COMPARISON_THEME }),
  };
}

export function validateEditorAppearance(value: unknown): EditorAppearance {
  if (
    typeof value !== "object" ||
    value === null ||
    !("theme" in value) ||
    !("fontSize" in value) ||
    (!isEditorBaseThemeId(value.theme) &&
      !isCustomEditorThemeId(value.theme)) ||
    typeof value.fontSize !== "number" ||
    !Number.isInteger(value.fontSize) ||
    (value.fontSize !== 0 &&
      value.fontSize !== -1 &&
      (value.fontSize < 10 || value.fontSize > 48))
  )
    throw new Error("EDITOR_APPEARANCE_INVALID");
  let adjustments: EditorAppearanceAdjustments | undefined;
  if ("adjustments" in value && value.adjustments !== undefined) {
    const source = value.adjustments;
    if (typeof source !== "object" || source === null || Array.isArray(source))
      throw new Error("EDITOR_APPEARANCE_INVALID");
    const { accentSource, metadataGap, ...themeValues } =
      source as EditorAppearanceAdjustments;
    if (
      (accentSource !== undefined && accentSource !== "host") ||
      (metadataGap !== undefined &&
        (!Number.isInteger(metadataGap) ||
          metadataGap < -150 ||
          metadataGap > 200))
    )
      throw new Error("EDITOR_APPEARANCE_INVALID");
    const {
      accentColor,
      fontFamily,
      fontWeight,
      width,
      lineHeight,
      marker,
      metadataPadding,
    } = validateEditorThemeOverrides(themeValues);
    const normalized = {
      accentColor,
      fontFamily,
      fontWeight,
      width,
      lineHeight,
      marker,
      metadataPadding,
      accentSource,
      metadataGap,
    };
    const entries = Object.entries(normalized).filter(
      ([, value]) => value !== undefined,
    );
    if (entries.length) adjustments = Object.fromEntries(entries);
  }
  return {
    theme: value.theme,
    fontSize: value.fontSize,
    ...(adjustments && { adjustments }),
  };
}

export function editorThemeIsDark(
  scheme: CustomEditorTheme["colorScheme"] | undefined,
  hostDark: boolean,
): boolean {
  if (scheme === "light" || scheme === "dark") return scheme === "dark";
  return hostDark;
}

export function editorAccentColor(
  appearance: EditorAppearance,
  custom: CustomEditorTheme | undefined,
  hostDark: boolean,
  hostAccent: string,
): string {
  const { accentSource, accentColor } = appearance.adjustments ?? {};
  if (accentSource === "host") return hostAccent;
  const themeId = custom?.baseTheme ?? appearance.theme;
  return (
    accentColor ??
    custom?.overrides.accentColor ??
    documentThemeAccent(
      themeId,
      editorThemeIsDark(custom?.colorScheme, hostDark),
    ) ??
    hostAccent
  );
}

export function readEditorAppearance(value: unknown): EditorAppearance {
  try {
    return validateEditorAppearance(
      typeof value === "string" ? JSON.parse(value) : undefined,
    );
  } catch {
    return { theme: "vscode", fontSize: 0 };
  }
}

export function createEditorAppearancePreference(
  store: {
    read(): unknown;
    write(value: string): void | Promise<void>;
  },
  themes?: Pick<EditorThemeLibrary, "find" | "subscribe">,
): EditorAppearancePreference {
  const listeners = new Set<() => void>();
  const get = (): EditorAppearance => {
    const saved = readEditorAppearance(store.read());
    return isCustomEditorThemeId(saved.theme) && !themes?.find(saved.theme)
      ? { ...saved, theme: "vscode" }
      : saved;
  };
  let queue = Promise.resolve();
  return {
    get,
    resolveTheme: (id) =>
      isCustomEditorThemeId(id) ? themes?.find(id) : undefined,
    async set(value) {
      const next = validateEditorAppearance(value);
      const operation = queue.then(async () => {
        if (isCustomEditorThemeId(next.theme) && !themes?.find(next.theme))
          throw new Error("EDITOR_APPEARANCE_THEME_MISSING");
        const current = readEditorAppearance(store.read());
        const serialized = JSON.stringify(next);
        if (serialized === JSON.stringify(current)) return;
        await store.write(serialized);
        for (const listener of listeners) listener();
      });
      queue = operation.catch(() => {});
      await operation;
    },
    subscribe(listener) {
      listeners.add(listener);
      const unsubscribeTheme = themes?.subscribe(listener);
      return () => {
        listeners.delete(listener);
        unsubscribeTheme?.();
      };
    },
  };
}

export const TASK_MARKER_COLORS = {
  accent:
    "var(--paraflow-task-accent, var(--paraflow-source-link, AccentColor))",
  border:
    "var(--paraflow-task-border, color-mix(in srgb, currentColor 62%, transparent))",
  check: "var(--paraflow-task-check, white)",
} as const;

export const EDITOR_TYPOGRAPHY = {
  bodyLineHeight: "1.6",
  paragraphGap: ".5em",
  quoteIndent: "1em",
  calloutIndent: "calc(1.25 * var(--paraflow-body-size, 1em))",
  listIndent: "1.5em",
  // Snap the diameter before the browser rounds each edge independently.
  bulletSize: "round(nearest, .375em, var(--paraflow-device-pixel, 1px))",
  headingSizes: ["1.8em", "1.55em", "1.3em", "1.15em", "1.05em", "1em"],
} as const;
