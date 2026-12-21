import type { CodeBlockOptions } from "./features/codeBlock/state";
import { CODE_SYNTAX_PALETTES, type CodeSyntaxPalette } from "./codePalette";
import {
  DEFAULT_EDITOR_BLOCK_DISPLAY,
  MATH_SOURCE_PALETTES,
  type EditorBlockDisplaySettings,
} from "./blockDisplay";
import {
  DEFAULT_EDITOR_CONTENT_OPTIONS,
  type EditorContentOptions,
} from "./contentOptions";

export interface EditorDisplaySettings
  extends EditorBlockDisplaySettings, EditorContentOptions {
  sourceLineNumberStyle: "compact" | "all" | "off";
  sourceActiveLine: boolean;
  sourceWhitespace: boolean;
  sourceTabSize: number;
  codeWordWrap: boolean;
  codeLineNumbers: boolean;
  codeLanguagePosition: CodeBlockOptions["languagePosition"];
  codeSyntaxPalette: CodeSyntaxPalette;
  paragraphIndent: boolean;
  paragraphSpacingEm: number;
  bodyTabMode: "fixed" | "tab-stops";
  bodyTabSize: number;
  sourceIndentGuides: boolean;
  sourceNewlineMarkers: boolean;
  sourceLineNumberPosition: "body-left" | "editor-left";
  sourceScrollLimit: boolean;
  readingBlankParagraphs: boolean;
  footerStatistics: "words" | "characters" | "both";
}

export const DEFAULT_EDITOR_DISPLAY: Readonly<EditorDisplaySettings> = {
  ...DEFAULT_EDITOR_BLOCK_DISPLAY,
  ...DEFAULT_EDITOR_CONTENT_OPTIONS,
  sourceLineNumberStyle: "compact",
  sourceActiveLine: true,
  sourceWhitespace: false,
  sourceTabSize: 4,
  codeWordWrap: true,
  codeLineNumbers: true,
  codeLanguagePosition: "bottom-right",
  codeSyntaxPalette: "theme",
  paragraphIndent: false,
  paragraphSpacingEm: -1,
  bodyTabMode: "fixed",
  bodyTabSize: 8,
  sourceIndentGuides: false,
  sourceNewlineMarkers: false,
  sourceLineNumberPosition: "body-left",
  sourceScrollLimit: true,
  readingBlankParagraphs: true,
  footerStatistics: "words",
};

export const EDITOR_DISPLAY_CHOICES = {
  sourceLineNumberStyle: ["compact", "all", "off"],
  codeLanguagePosition: ["off", "top-right", "bottom-right"],
  codeSyntaxPalette: CODE_SYNTAX_PALETTES,
  mathSourcePalette: MATH_SOURCE_PALETTES,
  calloutStyle: ["default", "obsidian"],
  commentDisplay: ["editing", "always"],
  sourcePasteMode: ["exact", "smart"],
  livePreviewPasteMode: ["exact", "smart"],
  bodyTabMode: ["fixed", "tab-stops"],
  sourceLineNumberPosition: ["body-left", "editor-left"],
  footerStatistics: ["words", "characters", "both"],
} as const;

export interface EditorDisplayPreference {
  get(): EditorDisplaySettings;
  subscribe(listener: (key: keyof EditorDisplaySettings) => void): () => void;
}

export function codeDisplayOptions(
  settings: EditorDisplaySettings,
): CodeBlockOptions {
  return {
    wordWrap: settings.codeWordWrap,
    lineNumbers: settings.codeLineNumbers,
    languagePosition: settings.codeLanguagePosition,
    syntaxPalette: settings.codeSyntaxPalette,
  };
}

export function createEditorDisplayPreference(store: {
  read(key: keyof EditorDisplaySettings | "sourceLineNumbers"): unknown;
  write(
    key: keyof EditorDisplaySettings,
    value: boolean | number | string,
  ): Promise<void>;
}) {
  const listeners = new Set<(key: keyof EditorDisplaySettings) => void>();
  const get = () => {
    const result = { ...DEFAULT_EDITOR_DISPLAY };
    const previousLineNumbers = store.read("sourceLineNumbers");
    if (typeof previousLineNumbers === "boolean")
      result.sourceLineNumberStyle = previousLineNumbers ? "all" : "off";
    for (const key of Object.keys(result) as (keyof EditorDisplaySettings)[]) {
      const stored = store.read(key);
      const value =
        key === "paragraphSpacingEm" &&
        typeof stored === "string" &&
        stored.trim()
          ? Number(stored)
          : stored;
      if (isDisplaySetting(key, value)) Object.assign(result, { [key]: value });
    }
    return result;
  };
  return {
    get,
    async set<K extends Exclude<keyof EditorDisplaySettings, "math">>(
      key: K,
      value: EditorDisplaySettings[K],
    ) {
      if (!isDisplaySetting(key, value))
        throw new Error("EDITOR_DISPLAY_VALUE_INVALID");
      if (get()[key] === value) return;
      await store.write(
        key,
        key === "paragraphSpacingEm" ? String(value) : value,
      );
      for (const listener of listeners) listener(key);
    },
    subscribe(listener: (key: keyof EditorDisplaySettings) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function isDisplaySetting(
  key: keyof EditorDisplaySettings,
  value: unknown,
): value is EditorDisplaySettings[keyof EditorDisplaySettings] {
  if (key === "math") return false;
  if (key === "sourceTabSize" || key === "bodyTabSize")
    return (
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 1 &&
      value <= (key === "sourceTabSize" ? 8 : 32)
    );
  if (key === "paragraphSpacingEm")
    return (
      typeof value === "number" && (value === -1 || (value >= 0 && value <= 10))
    );
  if (key in EDITOR_DISPLAY_CHOICES)
    return EDITOR_DISPLAY_CHOICES[
      key as keyof typeof EDITOR_DISPLAY_CHOICES
    ].some((choice) => choice === value);
  return typeof value === "boolean";
}
