import { cppLanguage } from "@codemirror/lang-cpp";
import { cssLanguage } from "@codemirror/lang-css";
import { htmlLanguage } from "@codemirror/lang-html";
import {
  javascriptLanguage,
  jsxLanguage,
  typescriptLanguage,
  tsxLanguage,
} from "@codemirror/lang-javascript";
import { jsonLanguage } from "@codemirror/lang-json";
import { pythonLanguage } from "@codemirror/lang-python";

const localParsers = new Map([
  ["cpp", cppLanguage],
  ["css", cssLanguage],
  ["html", htmlLanguage],
  ["javascript", javascriptLanguage],
  ["json", jsonLanguage],
  ["jsx", jsxLanguage],
  ["python", pythonLanguage],
  ["tsx", tsxLanguage],
  ["typescript", typescriptLanguage],
]);

// Match Typora's fence aliases without rewriting the author's token.
const aliases = new Map([
  ["c++", "cpp"],
  ["cc", "cpp"],
  ["c#", "csharp"],
  ["htmlmixed", "html"],
  ["js", "javascript"],
  ["py", "python"],
  ["react", "jsx"],
  ["ts", "typescript"],
  ["text/javascript", "javascript"],
  ["txt", "text"],
]);

export function codeLanguageParser(language: string) {
  const token = language.toLowerCase();
  return localParsers.get(aliases.get(token) ?? token);
}

const icons = {
  code: "M5 5 2 8l3 3M11 5l3 3-3 3M9 3 7 13",
  script:
    "M6 2h6v9a3 3 0 0 1-3 3H4a2 2 0 0 1-2-2v-1h6v1a2 2 0 0 0 4 0M6 2v7M8 5h2M8 8h2",
  terminal: "M2 4h12v9H2zM4 6l2 2-2 2M8 10h3",
  markup: "M5 4 1 8l4 4M11 4l4 4-4 4M9 2 7 14",
  data: "M2 4c0-3 12-3 12 0s-12 3-12 0v8c0 3 12 3 12 0V4M2 8c0 3 12 3 12 0",
  diagram: "M5 1h6v4H5zM1 11h5v4H1zM10 11h5v4h-5zM8 5v3M3.5 11V8h9v3",
  text: "M3 3h10M3 6h7M3 9h10M3 12h7",
};

type LanguageIcon = keyof typeof icons;
const groups: Record<LanguageIcon, readonly string[]> = {
  code: [
    "c",
    "cpp",
    "csharp",
    "go",
    "java",
    "kotlin",
    "rust",
    "swift",
    "typescript",
  ],
  script: ["javascript", "lua", "php", "python", "ruby"],
  terminal: ["bash", "dockerfile", "powershell", "shell"],
  markup: ["css", "html", "jsx", "markdown", "scss", "tsx", "xml"],
  data: ["json", "sql", "toml", "yaml"],
  diagram: ["mermaid", "dot", "graphviz", "echarts", "abc"],
  text: ["diff", "plaintext", "text"],
};
const iconByLanguage = new Map(
  (Object.keys(groups) as LanguageIcon[]).flatMap((icon) =>
    groups[icon].map((language) => [language, icon] as const),
  ),
);
const suggestedLanguages = [...iconByLanguage.keys(), ...aliases.keys()].sort();

export function codeLanguageSuggestions(input: string): readonly string[] {
  const query = input.trim().toLowerCase();
  const canonical = aliases.get(query) ?? query;
  return suggestedLanguages.filter(
    (language) =>
      language !== query &&
      (language.startsWith(query) ||
        (aliases.get(language) ?? language) === canonical),
  );
}

export function codeLanguageIcon(
  document: Document,
  language: string,
): Element {
  const namespace = "http://www.w3.org/2000/svg";
  const category =
    iconByLanguage.get(aliases.get(language) ?? language) ?? "code";
  const icon = document.createElementNS(namespace, "svg");
  icon.setAttribute("class", "paraflow-code-language-icon");
  icon.setAttribute("viewBox", "0 0 16 16");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("data-category", category);
  const path = document.createElementNS(namespace, "path");
  path.setAttribute("d", icons[category]);
  icon.append(path);
  return icon;
}
