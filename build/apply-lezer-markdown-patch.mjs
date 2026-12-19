import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";
import process from "node:process";
import console from "node:console";

const patchFile = new URL(
  "./patches/lezer-markdown-1.7.2.patch",
  import.meta.url,
);
const files = ["index.js", "index.cjs", "index.d.ts", "index.d.cts"];

/** Apply only the reviewed 1.7.2 patch; validate every file before writing any. */
export async function applyLezerMarkdownPatch({
  packageRoot = fileURLToPath(
    new URL("../node_modules/@lezer/markdown/", import.meta.url),
  ),
} = {}) {
  const metadata = JSON.parse(
    await readFile(resolve(packageRoot, "package.json"), "utf8"),
  );
  if (metadata.name !== "@lezer/markdown" || metadata.version !== "1.7.2")
    throw new Error(
      `Expected @lezer/markdown 1.7.2, found ${metadata.name} ${metadata.version}`,
    );
  const sections = (await readFile(patchFile, "utf8"))
    .split(/^--- a\/dist\//m)
    .slice(1);
  if (sections.length !== files.length)
    throw new Error("Unexpected Markdown patch file count");
  const updates = [];
  for (const [index, section] of sections.entries()) {
    const [name] = section.split("\n");
    if (name !== files[index])
      throw new Error(`Unexpected Markdown patch target ${name}`);
    const target = resolve(packageRoot, "dist", name);
    const original = await readFile(target, "utf8");
    let content = original;
    for (const hunk of section.split(/^@@[^\n]*\n/m).slice(1)) {
      const before = [],
        after = [];
      for (const line of hunk.trimEnd().split("\n")) {
        if (line[0] === " " || line[0] === "-") before.push(line.slice(1));
        if (line[0] === " " || line[0] === "+") after.push(line.slice(1));
      }
      const oldText = before.join("\n") + "\n";
      const newText = after.join("\n") + "\n";
      const oldParts = content.split(oldText);
      const newParts = content.split(newText);
      if (newParts.length === 2 && !newParts.join("").includes(oldText))
        continue;
      if (oldParts.length !== 2 || newParts.length !== 1)
        throw new Error(
          `Unknown or ambiguous Markdown patch context in ${name}`,
        );
      content = oldParts.join(newText);
    }
    updates.push({ target, content, changed: content !== original });
  }
  for (const update of updates)
    if (update.changed) await writeFile(update.target, update.content);
  return {
    version: metadata.version,
    changedFiles: updates.filter((update) => update.changed).length,
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const result = await applyLezerMarkdownPatch(
    process.argv[2] ? { packageRoot: process.argv[2] } : {},
  );
  console.log(
    `@lezer/markdown ${result.version}: patched ${result.changedFiles} files`,
  );
}
