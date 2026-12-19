const OPEN_DEFAULT_APP_BINDING = "Ctrl+Shift+O";

export const EDITOR_SHORTCUT_COMMANDS = [
  { id: "toggle-reading", category: "view", defaultBindings: ["Ctrl+E"] },
  { id: "toggle-source", category: "view", defaultBindings: ["Ctrl+/"] },
  { id: "toggle-outline", category: "view", defaultBindings: ["Ctrl+L"] },
  {
    id: "toggle-context-pane",
    category: "view",
    defaultBindings: ["Ctrl+Shift+L"],
  },
  { id: "save", category: "view", defaultBindings: ["Ctrl+S"] },
  {
    id: "open-default-app",
    category: "view",
    defaultBindings: [OPEN_DEFAULT_APP_BINDING],
  },
  { id: "heading-0", category: "structure", defaultBindings: ["Ctrl+Alt+0"] },
  { id: "heading-1", category: "structure", defaultBindings: ["Ctrl+Alt+1"] },
  { id: "heading-2", category: "structure", defaultBindings: ["Ctrl+Alt+2"] },
  { id: "heading-3", category: "structure", defaultBindings: ["Ctrl+Alt+3"] },
  { id: "heading-4", category: "structure", defaultBindings: ["Ctrl+Alt+4"] },
  { id: "heading-5", category: "structure", defaultBindings: ["Ctrl+Alt+5"] },
  { id: "heading-6", category: "structure", defaultBindings: ["Ctrl+Alt+6"] },
  { id: "insert-link", category: "format", defaultBindings: ["Ctrl+K"] },
  { id: "insert-image", category: "format", defaultBindings: ["Ctrl+Alt+I"] },
  {
    id: "insert-wiki-link",
    category: "format",
    defaultBindings: ["Ctrl+Alt+K"],
  },
  {
    id: "insert-table",
    category: "structure",
    defaultBindings: ["Ctrl+Alt+T"],
  },
  { id: "bold", category: "format", defaultBindings: ["Ctrl+B"] },
  { id: "italic", category: "format", defaultBindings: ["Ctrl+I"] },
  { id: "highlight", category: "format", defaultBindings: [] },
  {
    id: "strikethrough",
    category: "format",
    defaultBindings: ["Ctrl+Shift+X"],
  },
  { id: "inline-code", category: "format", defaultBindings: ["Ctrl+`"] },
  { id: "clear-formatting", category: "format", defaultBindings: ["Ctrl+\\"] },
  {
    id: "blockquote",
    category: "structure",
    defaultBindings: ["Ctrl+Shift+Q"],
  },
  {
    id: "bullet-list",
    category: "structure",
    defaultBindings: ["Ctrl+Shift+8"],
  },
  {
    id: "ordered-list",
    category: "structure",
    defaultBindings: ["Ctrl+Shift+7"],
  },
  { id: "task", category: "structure", defaultBindings: ["Ctrl+Shift+9"] },
  {
    id: "insert-code-block",
    category: "structure",
    defaultBindings: ["Ctrl+Alt+C"],
  },
  {
    id: "insert-math-block",
    category: "structure",
    defaultBindings: ["Ctrl+Shift+M"],
  },
  { id: "find", category: "search", defaultBindings: ["Ctrl+F"] },
  { id: "replace", category: "search", defaultBindings: ["Ctrl+H"] },
  { id: "find-next", category: "search", defaultBindings: ["F3", "Ctrl+G"] },
  {
    id: "find-previous",
    category: "search",
    defaultBindings: ["Shift+F3", "Ctrl+Shift+G"],
  },
  { id: "go-to-line", category: "search", defaultBindings: ["Ctrl+Alt+G"] },
  {
    id: "select-selection-matches",
    category: "search",
    defaultBindings: ["Ctrl+F2"],
  },
  {
    id: "font-increase",
    category: "appearance",
    defaultBindings: ["Ctrl+Shift+="],
  },
  {
    id: "font-decrease",
    category: "appearance",
    defaultBindings: ["Ctrl+Shift+-"],
  },
  {
    id: "font-reset",
    category: "appearance",
    defaultBindings: [],
  },
] as const;

export type EditorShortcutCommand =
  (typeof EDITOR_SHORTCUT_COMMANDS)[number]["id"];
export type EditorShortcutBindings = Record<EditorShortcutCommand, string[]>;

export interface EditorShortcutIssue {
  code:
    | "invalid-config"
    | "invalid-binding"
    | "reserved-binding"
    | "duplicate-binding";
  command?: string;
  binding?: string;
  conflictingCommand?: EditorShortcutCommand;
}

export class EditorShortcutValidationError extends Error {
  constructor(public readonly issues: EditorShortcutIssue[]) {
    super(
      `EDITOR_SHORTCUT_INVALID: ${issues.map((issue) => `${issue.code}${issue.binding ? ` (${issue.binding})` : ""}`).join(", ")}`,
    );
    this.name = "EditorShortcutValidationError";
  }
}

const modifierAliases: Record<string, string> = {
  ctrl: "Ctrl",
  control: "Ctrl",
  alt: "Alt",
  option: "Alt",
  shift: "Shift",
  meta: "Meta",
  cmd: "Meta",
  command: "Meta",
  win: "Meta",
  super: "Meta",
};
const modifierOrder = ["Ctrl", "Alt", "Shift", "Meta"];
const namedKeys: Record<string, string> = {
  space: "Space",
  spacebar: "Space",
  esc: "Escape",
  escape: "Escape",
  enter: "Enter",
  return: "Enter",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  del: "Delete",
  insert: "Insert",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
  slash: "/",
  backslash: "\\",
  backquote: "`",
  backtick: "`",
  minus: "-",
  equal: "=",
  equals: "=",
  comma: ",",
  period: ".",
};
const shiftedKeys: Record<string, string> = {
  "!": "1",
  "@": "2",
  "#": "3",
  $: "4",
  "%": "5",
  "^": "6",
  "&": "7",
  "*": "8",
  "(": "9",
  ")": "0",
  "~": "`",
  _: "-",
  "+": "=",
  "{": "[",
  "}": "]",
  "|": "\\",
  ":": ";",
  '"': "'",
  "<": ",",
  ">": ".",
  "?": "/",
};
const codeKeys: Record<string, string> = {
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
};

function invalidBinding(binding: string): never {
  throw new EditorShortcutValidationError([
    { code: "invalid-binding", binding },
  ]);
}

function normalizedKey(value: string): string | undefined {
  if (value === " ") return "Space";
  if (/^[a-z0-9]$/i.test(value)) return value.toUpperCase();
  if (/^[`\-=[\]\\;',./]$/.test(value)) return value;
  if (/^f(?:[1-9]|1\d|2[0-4])$/i.test(value)) return value.toUpperCase();
  const lower = value.toLowerCase();
  return Object.hasOwn(namedKeys, lower) ? namedKeys[lower] : undefined;
}

export function normalizeEditorShortcut(binding: string): string {
  const source = binding.trim();
  const parts = source.endsWith("++")
    ? [...source.slice(0, -1).split("+").slice(0, -1), "+"]
    : source.split("+");
  const modifiers = new Set<string>();
  let key: string | undefined;
  for (const rawPart of parts) {
    const part = rawPart.trim();
    const lower = part.toLowerCase();
    const modifier = Object.hasOwn(modifierAliases, lower)
      ? modifierAliases[lower]
      : undefined;
    if (modifier) {
      if (modifiers.has(modifier) || key) invalidBinding(binding);
      modifiers.add(modifier);
    } else {
      if (key || !part) invalidBinding(binding);
      const shiftedKey = Object.hasOwn(shiftedKeys, part)
        ? shiftedKeys[part]
        : lower === "plus"
          ? "="
          : undefined;
      if (shiftedKey) modifiers.add("Shift");
      key = shiftedKey ?? normalizedKey(part);
      if (!key) invalidBinding(binding);
    }
  }
  if (!key) invalidBinding(binding);
  // Printable keys without a command modifier belong to text input.
  if (
    key.length === 1 &&
    !["Ctrl", "Alt", "Meta"].some((modifier) => modifiers.has(modifier))
  )
    invalidBinding(binding);
  return [
    ...modifierOrder.filter((modifier) => modifiers.has(modifier)),
    key,
  ].join("+");
}

export function isReservedEditorShortcut(binding: string): boolean {
  const key = normalizeEditorShortcut(binding);
  return (
    /^(?:Ctrl|Meta)\+[1-9]$/.test(key) ||
    /^(?:Ctrl|Meta)\+(?:Shift\+)?(?:W|T|Tab|PageUp|PageDown)$/.test(key) ||
    /^(?:Ctrl|Meta)\+(?:Q|,)$/.test(key) ||
    /^(?:Alt\+(?:Shift\+)?Tab|Alt\+F4|Ctrl\+Alt\+Delete|Ctrl\+Shift\+Escape|F11)$/.test(
      key,
    ) ||
    /^(?:Shift\+)?(?:Tab|Enter|Escape|Backspace|Delete|Home|End|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|PageUp|PageDown|Space)$/.test(
      key,
    )
  );
}

export function createDefaultEditorShortcutBindings(): EditorShortcutBindings {
  return Object.fromEntries(
    EDITOR_SHORTCUT_COMMANDS.map(({ id, defaultBindings }) => [
      id,
      [...defaultBindings],
    ]),
  ) as EditorShortcutBindings;
}

export function validateEditorShortcutBindings(
  value: unknown,
  legacy = false,
): EditorShortcutBindings {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new EditorShortcutValidationError([{ code: "invalid-config" }]);
  const bindings = createDefaultEditorShortcutBindings();
  const issues: EditorShortcutIssue[] = [];
  for (const [command, input] of Object.entries(value)) {
    if (
      !Object.hasOwn(bindings, command) ||
      !Array.isArray(input) ||
      input.some((binding) => typeof binding !== "string")
    ) {
      issues.push({ code: "invalid-config", command });
      continue;
    }
    const normalized: string[] = [];
    for (const binding of input as string[]) {
      try {
        normalized.push(normalizeEditorShortcut(binding));
      } catch (error) {
        if (!(error instanceof EditorShortcutValidationError)) throw error;
        issues.push(...error.issues.map((issue) => ({ ...issue, command })));
      }
    }
    bindings[command as EditorShortcutCommand] = normalized;
  }
  // Keep the user's existing assignment when loading settings saved before this command existed.
  if (
    !Object.hasOwn(value, "open-default-app") &&
    EDITOR_SHORTCUT_COMMANDS.some(
      ({ id }) =>
        id !== "open-default-app" &&
        bindings[id].includes(OPEN_DEFAULT_APP_BINDING),
    )
  ) {
    bindings["open-default-app"] = [];
  }
  if (legacy) {
    const task = bindings.task;
    const assignedElsewhere = (command: EditorShortcutCommand, key: string) =>
      EDITOR_SHORTCUT_COMMANDS.some(
        ({ id }) => id !== command && bindings[id].includes(key),
      );
    if (task.length === 1 && task[0] === "Ctrl+L") {
      bindings.task = assignedElsewhere("task", "Ctrl+Shift+9")
        ? []
        : ["Ctrl+Shift+9"];
    } else if (
      !Object.hasOwn(value, "task") &&
      assignedElsewhere("task", "Ctrl+Shift+9")
    ) {
      bindings.task = [];
    }
    for (const command of [
      "toggle-outline",
      "toggle-context-pane",
      "select-selection-matches",
    ] as const) {
      if (
        !Object.hasOwn(value, command) &&
        assignedElsewhere(command, bindings[command][0])
      )
        bindings[command] = [];
    }
  }
  const owners = new Map<string, EditorShortcutCommand>();
  for (const { id } of EDITOR_SHORTCUT_COMMANDS) {
    for (const binding of bindings[id]) {
      if (isReservedEditorShortcut(binding))
        issues.push({ code: "reserved-binding", command: id, binding });
      const owner = owners.get(binding);
      if (owner)
        issues.push({
          code: "duplicate-binding",
          command: id,
          binding,
          conflictingCommand: owner,
        });
      else owners.set(binding, id);
    }
  }
  if (issues.length) throw new EditorShortcutValidationError(issues);
  return bindings;
}

export function parseEditorShortcutBindings(
  value: unknown,
): EditorShortcutBindings {
  if (value === undefined || value === null || value === "")
    return createDefaultEditorShortcutBindings();
  let parsed: unknown;
  try {
    parsed = typeof value === "string" ? JSON.parse(value) : undefined;
  } catch {
    throw new EditorShortcutValidationError([{ code: "invalid-config" }]);
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed) ||
    !("version" in parsed) ||
    (parsed.version !== 1 && parsed.version !== 2) ||
    !("bindings" in parsed) ||
    Object.keys(parsed).some((key) => key !== "version" && key !== "bindings")
  )
    throw new EditorShortcutValidationError([{ code: "invalid-config" }]);
  return validateEditorShortcutBindings(parsed.bindings, parsed.version === 1);
}

export function serializeEditorShortcutBindings(
  value: EditorShortcutBindings,
): string {
  return JSON.stringify({
    version: 2,
    bindings: validateEditorShortcutBindings(value),
  });
}

export interface EditorShortcutKeyboardEvent {
  key: string;
  code?: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
  getModifierState?(key: string): boolean;
}

export function editorShortcutFromEvent(
  event: EditorShortcutKeyboardEvent,
): string | undefined {
  if (
    event.isComposing ||
    event.keyCode === 229 ||
    event.getModifierState?.("AltGraph") ||
    ["Dead", "Process", "Unidentified"].includes(event.key)
  )
    return undefined;
  let key = normalizedKey(event.key);
  // Shift+digit and punctuation bindings describe the physical base key.
  if (event.code && /^Digit[0-9]$/.test(event.code)) key = event.code.slice(5);
  else if (event.code && Object.hasOwn(codeKeys, event.code))
    key = codeKeys[event.code];
  else if (Object.hasOwn(shiftedKeys, event.key)) key = shiftedKeys[event.key];
  if (!key) return undefined;
  return [
    event.ctrlKey && "Ctrl",
    event.altKey && "Alt",
    event.shiftKey && "Shift",
    event.metaKey && "Meta",
    key,
  ]
    .filter(Boolean)
    .join("+");
}

export function matchEditorShortcut(
  event: EditorShortcutKeyboardEvent,
  bindings: EditorShortcutBindings,
): EditorShortcutCommand | undefined {
  const binding = editorShortcutFromEvent(event);
  if (!binding) return undefined;
  return EDITOR_SHORTCUT_COMMANDS.find(({ id }) =>
    bindings[id].includes(binding),
  )?.id;
}

export interface EditorShortcutPreference {
  get(): EditorShortcutBindings;
  set(value: EditorShortcutBindings): Promise<void>;
  subscribe(listener: () => void): () => void;
}

export function createEditorShortcutPreference(store: {
  read(): unknown;
  write(value: string): void | Promise<void>;
}): EditorShortcutPreference {
  const listeners = new Set<() => void>();
  const get = () => parseEditorShortcutBindings(store.read());
  let queue = Promise.resolve();
  return {
    get,
    async set(value) {
      const serialized = serializeEditorShortcutBindings(value);
      const operation = queue.then(async () => {
        const current = store.read();
        if (
          serialized === current ||
          ((current === undefined || current === null || current === "") &&
            serialized ===
              serializeEditorShortcutBindings(
                createDefaultEditorShortcutBindings(),
              ))
        )
          return;
        await store.write(serialized);
        for (const listener of listeners) listener();
      });
      queue = operation.catch(() => {});
      await operation;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
