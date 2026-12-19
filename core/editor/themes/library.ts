import { DOCUMENT_THEMES, type DocumentThemeId } from "./documentThemes";
import { readTyporaAppearance } from "./typoraCss";

export type EditorBaseThemeId = "vscode" | "paper" | "slate" | DocumentThemeId;
export type CustomEditorThemeId = `custom-${string}`;
export type EditorThemeId = EditorBaseThemeId | CustomEditorThemeId;

export const EDITOR_BASE_THEME_IDS: readonly EditorBaseThemeId[] = [
  "vscode",
  "paper",
  "slate",
  ...(Object.keys(DOCUMENT_THEMES) as DocumentThemeId[]),
];

export type EditorThemeOverrides = Readonly<{
  fontFamily?: string;
  codeFontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  width?: number;
  lineHeight?: number;
  accentColor?: string;
  foreground?: string;
  background?: string;
  marker?: "layered" | "disc" | "circle" | "square";
  metadataPadding?: number;
}>;

export type CustomEditorTheme = Readonly<{
  id: CustomEditorThemeId;
  name: string;
  baseTheme: EditorBaseThemeId;
  colorScheme: "inherit" | "light" | "dark";
  overrides: EditorThemeOverrides;
}>;

export type EditorThemeDraft = Omit<CustomEditorTheme, "id">;

export interface EditorThemeLibrary {
  get(): readonly CustomEditorTheme[];
  find(id: string): CustomEditorTheme | undefined;
  create(draft: EditorThemeDraft): Promise<CustomEditorTheme>;
  update(theme: CustomEditorTheme): Promise<CustomEditorTheme>;
  duplicate(id: CustomEditorThemeId, name?: string): Promise<CustomEditorTheme>;
  remove(id: CustomEditorThemeId): Promise<void>;
  import(text: string, filename?: string): Promise<CustomEditorTheme>;
  export(id: CustomEditorThemeId): string;
  subscribe(listener: () => void): () => void;
}

const FORMAT = "paraflow-editor-theme";
const SCHEMA_VERSION = 1;
const TYPORA_BASE_THEMES: readonly DocumentThemeId[] = [
  "github",
  "night",
  "newsprint",
  "pixyll",
  "whitey",
];
export const DEFAULT_EDITOR_THEME_LIBRARY = JSON.stringify({
  schemaVersion: SCHEMA_VERSION,
  themes: [],
});

const UNQUOTED_FONT =
  /^(?:-?[\p{L}_][\p{L}\p{M}\p{N}_-]*)(?: +[\p{L}_][\p{L}\p{M}\p{N}_-]*)*$/u;
const QUOTED_FONT = /^[\p{L}\p{M}\p{N} ._-]+$/u;
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const NUMERIC_BOUNDS = {
  fontSize: [10, 48],
  fontWeight: [100, 900],
  width: [320, 1600],
  lineHeight: [1, 2.5],
  metadataPadding: [0, 100],
} as const;

export function isCustomEditorThemeId(id: unknown): id is CustomEditorThemeId {
  return typeof id === "string" && /^custom-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);
}

export function isEditorBaseThemeId(id: unknown): id is EditorBaseThemeId {
  return EDITOR_BASE_THEME_IDS.some((base) => base === id);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("Invalid editor theme JSON");
  }
}

function fontFamily(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 300) return undefined;
  const families = value.split(",").map((family) => family.trim());
  if (
    !families.every((family) => {
      const quoted = family[0] === '"' || family[0] === "'";
      return quoted
        ? family.endsWith(family[0]) && QUOTED_FONT.test(family.slice(1, -1))
        : UNQUOTED_FONT.test(family);
    })
  )
    return undefined;
  return families.join(", ");
}

export function validateEditorThemeOverrides(
  value: unknown,
): EditorThemeOverrides {
  if (!isRecord(value)) throw new Error("Invalid editor theme overrides");
  const overrides: {
    -readonly [Key in keyof EditorThemeOverrides]: EditorThemeOverrides[Key];
  } = {};
  for (const key of ["fontFamily", "codeFontFamily"] as const) {
    if (value[key] === undefined) continue;
    const font = fontFamily(value[key]);
    if (!font) throw new Error(`Invalid editor theme ${key}`);
    overrides[key] = font;
  }
  for (const key of Object.keys(NUMERIC_BOUNDS) as Array<
    keyof typeof NUMERIC_BOUNDS
  >) {
    const number = value[key];
    if (number === undefined) continue;
    const [min, max] = NUMERIC_BOUNDS[key];
    if (
      typeof number !== "number" ||
      !Number.isFinite(number) ||
      number < min ||
      number > max
    )
      throw new Error(`Invalid editor theme ${key}`);
    overrides[key] = number;
  }
  for (const key of ["accentColor", "foreground", "background"] as const) {
    const color = value[key];
    if (color === undefined) continue;
    if (typeof color !== "string" || !COLOR.test(color))
      throw new Error(`Invalid editor theme ${key}`);
    overrides[key] =
      color.length === 4
        ? `#${[...color.slice(1)].map((digit) => digit.repeat(2)).join("")}`.toLowerCase()
        : color.toLowerCase();
  }
  const marker = value.marker;
  if (marker !== undefined) {
    if (
      marker !== "layered" &&
      marker !== "disc" &&
      marker !== "circle" &&
      marker !== "square"
    )
      throw new Error("Invalid editor theme marker");
    overrides.marker = marker;
  }
  return Object.freeze(overrides);
}

function readDraft(value: unknown): EditorThemeDraft {
  if (!isRecord(value) || typeof value.name !== "string")
    throw new Error("Invalid editor theme profile");
  const { baseTheme, colorScheme } = value;
  const name = value.name.trim();
  if (!name || /\p{Cc}/u.test(name) || name.length > 100)
    throw new Error("Invalid editor theme name");
  if (!isEditorBaseThemeId(baseTheme))
    throw new Error("Unknown base editor theme");
  if (
    colorScheme !== "inherit" &&
    colorScheme !== "light" &&
    colorScheme !== "dark"
  )
    throw new Error("Invalid editor theme color scheme");
  return {
    name,
    baseTheme,
    colorScheme,
    overrides: validateEditorThemeOverrides(value.overrides),
  };
}

function readTheme(value: unknown): CustomEditorTheme {
  if (!isRecord(value) || !isCustomEditorThemeId(value.id))
    throw new Error("Invalid editor theme ID");
  return Object.freeze({ id: value.id, ...readDraft(value) });
}

function readLibrary(value: unknown): readonly CustomEditorTheme[] {
  if (value === undefined || value === "") return [];
  const library = typeof value === "string" ? parseJson(value) : value;
  if (
    !isRecord(library) ||
    library.schemaVersion !== SCHEMA_VERSION ||
    !Array.isArray(library.themes)
  )
    throw new Error("Unsupported editor theme library");
  const themes = library.themes.map(readTheme);
  if (new Set(themes.map(({ id }) => id)).size !== themes.length)
    throw new Error("Duplicate editor theme IDs");
  return Object.freeze(themes);
}

function readParaFlowSettings(
  value: Record<string, unknown>,
): EditorThemeDraft {
  const { contentThemeId, themeOverrides } = value;
  if (
    (contentThemeId !== null && typeof contentThemeId !== "string") ||
    !isRecord(themeOverrides)
  )
    throw new Error("Unsupported editor theme file");
  const id = contentThemeId ?? "paraflow-follow";
  let baseTheme = id;
  if (id === "paraflow-follow") baseTheme = "vscode";
  else if (id === "builtin-classic") baseTheme = "paraflow-classic";
  else if (id.startsWith("typora-")) baseTheme = id.slice("typora-".length);
  else if (!id.startsWith("vnote-"))
    throw new Error("Unsupported ParaFlow base theme");
  if (!isEditorBaseThemeId(baseTheme))
    throw new Error("Unsupported ParaFlow base theme");

  const entry = themeOverrides[id];
  if (entry !== undefined && !isRecord(entry))
    throw new Error("Invalid ParaFlow theme overrides");
  const overrides = {} as Record<string, unknown>;
  for (const key of [
    "fontFamily",
    "fontSize",
    "fontWeight",
    "width",
    "lineHeight",
    "accentColor",
    "marker",
    "metadataPadding",
  ]) {
    if (entry?.[key] !== undefined && entry[key] !== "host")
      overrides[key] = entry[key];
  }
  return readDraft({
    name: `ParaFlow ${id}`,
    baseTheme,
    colorScheme: "inherit",
    overrides,
  });
}

function readCssImport(text: string, filename?: string): EditorThemeDraft {
  const overrides = Object.fromEntries(
    Object.entries(readTyporaAppearance(text)).flatMap(([key, value]) => {
      try {
        return Object.entries(validateEditorThemeOverrides({ [key]: value }));
      } catch {
        return [];
      }
    }),
  );
  if (!Object.keys(overrides).length)
    throw new Error("No supported Typora theme properties found");
  const basename = filename
    ?.split(/[/\\]/u)
    .at(-1)
    ?.replace(/\.css$/i, "");
  const baseTheme = TYPORA_BASE_THEMES.find(
    (id) => basename?.toLowerCase().replace(/^typora-/, "") === id,
  );
  return readDraft({
    name: basename || "Typora theme",
    baseTheme: baseTheme ?? "github",
    colorScheme: "inherit",
    overrides,
  });
}

function readImport(
  text: string,
  filename?: string,
): {
  draft: EditorThemeDraft;
  id?: CustomEditorThemeId;
} {
  const first = text.trimStart()[0];
  if (
    /\.css$/i.test(filename ?? "") ||
    (!filename && first !== "{" && first !== "[")
  )
    return { draft: readCssImport(text, filename) };
  const value = parseJson(text);
  if (!isRecord(value)) throw new Error("Unsupported editor theme file");
  if (value.format !== FORMAT) return { draft: readParaFlowSettings(value) };
  if (value.schemaVersion !== SCHEMA_VERSION)
    throw new Error("Unsupported editor theme version");
  const { id, ...draft } = readTheme(value.theme);
  return { draft, id };
}

function newThemeId(
  themes: readonly CustomEditorTheme[],
  name: string,
  preferred?: CustomEditorThemeId,
): CustomEditorThemeId {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const base = preferred ?? `custom-${slug || "theme"}`;
  const used = new Set(themes.map(({ id }) => id));
  let id: CustomEditorThemeId = base;
  for (let suffix = 2; used.has(id); suffix++) id = `${base}-${suffix}`;
  return id;
}

export function createEditorThemeLibrary(storage: {
  read(): unknown;
  write(value: string): void | Promise<void>;
}): EditorThemeLibrary {
  const get = () => readLibrary(storage.read());
  const find = (id: string) => get().find((theme) => theme.id === id);
  const listeners = new Set<() => void>();
  let pending = Promise.resolve();

  function mutate<Result>(
    apply: (themes: CustomEditorTheme[]) => Result,
  ): Promise<Result> {
    const operation = pending.then(async () => {
      const themes = [...get()];
      const result = apply(themes);
      await storage.write(
        JSON.stringify({ schemaVersion: SCHEMA_VERSION, themes }),
      );
      for (const listener of listeners) listener();
      return result;
    });
    pending = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }

  function themeIndex(
    themes: readonly CustomEditorTheme[],
    id: CustomEditorThemeId,
  ): number {
    const index = themes.findIndex((theme) => theme.id === id);
    if (index === -1) throw new Error("Unknown editor theme");
    return index;
  }

  function insert(
    themes: CustomEditorTheme[],
    draft: EditorThemeDraft,
    preferred?: CustomEditorThemeId,
  ): CustomEditorTheme {
    const contents = readDraft(draft);
    const theme = Object.freeze({
      id: newThemeId(themes, contents.name, preferred),
      ...contents,
    });
    themes.push(theme);
    return theme;
  }

  return {
    get,
    find,
    create: (draft) => mutate((themes) => insert(themes, draft)),
    update: (candidate) =>
      mutate((themes) => {
        const theme = readTheme(candidate);
        themes[themeIndex(themes, theme.id)] = theme;
        return theme;
      }),
    duplicate: (id, name) =>
      mutate((themes) => {
        const original = themes[themeIndex(themes, id)];
        return insert(themes, {
          ...original,
          name: name ?? `${original.name.slice(0, 95)} copy`,
        });
      }),
    remove: (id) =>
      mutate((themes) => {
        themes.splice(themeIndex(themes, id), 1);
      }),
    import: (text, filename) =>
      mutate((themes) => {
        const { draft, id } = readImport(text, filename);
        return insert(themes, draft, id);
      }),
    export: (id) => {
      const theme = find(id);
      if (!theme) throw new Error("Unknown editor theme");
      return `${JSON.stringify({ format: FORMAT, schemaVersion: SCHEMA_VERSION, theme }, null, 2)}\n`;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
