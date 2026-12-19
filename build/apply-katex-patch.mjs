import process from "node:process";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";

/** Expose the group builders to the local bbox extension in both bundles. */
export async function applyKatexPatch() {
  const packageRoot = fileURLToPath(
    new URL("../node_modules/katex/", import.meta.url),
  );
  const { version } = JSON.parse(
    await readFile(resolve(packageRoot, "package.json"), "utf8"),
  );
  if (version !== "0.16.47")
    throw new Error("Expected KaTeX 0.16.47, found " + version);

  const originalEntry = "  __defineFunction: defineFunction,\n";
  const bundles = [
    ["katex.js", "buildGroup", "buildMathML_buildGroup"],
    ["katex.mjs", "buildGroup$1", "buildGroup"],
  ];
  const updates = await Promise.all(
    bundles.map(async ([file, html, mathml]) => {
      const path = resolve(packageRoot, "dist", file);
      const source = await readFile(path, "utf8");
      const entries = [
        originalEntry,
        "  __buildHtmlGroup: " + html + ",\n",
        "  __buildMathmlGroup: " + mathml + ",\n",
        "  __makeSpan: makeSpan,\n",
        "  __calculateSize: calculateSize,\n",
        "  __MathNode: MathNode,\n",
      ].join("");
      const vListEntry = "  __makeVList: makeVList,\n";
      const updated = entries + vListEntry;
      if (source.split(updated).length === 2) return null;
      if (source.split(entries).length === 2)
        return { path, contents: source.replace(entries, () => updated) };
      if (
        source.split(originalEntry).length !== 2 ||
        source.includes("__buildHtmlGroup")
      )
        throw new Error("Unexpected KaTeX patch context in " + file);
      return { path, contents: source.replace(originalEntry, () => updated) };
    }),
  );

  for (const update of updates)
    if (update) await writeFile(update.path, update.contents);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await applyKatexPatch();
