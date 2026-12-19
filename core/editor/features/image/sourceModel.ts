import { EditorSelection, type Text } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import { decodeString } from "micromark-util-decode-string";
import { editorFrontmatter } from "../../../markdown/frontmatter";
import { parseWikiImageEmbed } from "../../../markdown/wikiImage";

export interface ImageRange {
  readonly from: number;
  readonly to: number;
}

export interface ImageSource {
  readonly block: ImageRange;
  readonly syntax: ImageRange;
  readonly destination: ImageRange;
  readonly alt: ImageRange | null;
  readonly title: ImageRange | null;
  readonly resourceSource: string;
  readonly altText: string;
  readonly wiki?: true;
  readonly width?: number;
}

export interface ImageSourceIndex {
  readonly doc: Text;
  readonly tree: Tree;
  readonly images: readonly ImageSource[];
}

export function buildImageSourceIndex(doc: Text, tree: Tree): ImageSourceIndex {
  const metadata = editorFrontmatter({
    length: doc.length,
    read: (from, to) => doc.sliceString(from, to),
  });
  const images: ImageSource[] = [];
  for (
    let paragraph = tree.topNode.firstChild;
    paragraph;
    paragraph = paragraph.nextSibling
  ) {
    if (
      paragraph.name !== "Paragraph" ||
      (metadata && paragraph.from < metadata.to)
    )
      continue;
    const image = paragraph.firstChild;
    if (image?.name !== "Image" || image.nextSibling) continue;
    const block = {
      from: doc.lineAt(paragraph.from).from,
      to: doc.lineAt(paragraph.to).to,
    };
    if (
      !/^[ \t]*$/.test(doc.sliceString(block.from, image.from)) ||
      !/^[ \t]*$/.test(doc.sliceString(image.to, block.to))
    )
      continue;
    const syntax = { from: image.from, to: image.to };
    const wiki = parseWikiImageEmbed(
      doc.sliceString(image.from, image.to),
      image.from,
    );
    if (wiki) {
      images.push({
        block,
        syntax,
        destination: wiki.destination,
        alt: null,
        title: null,
        resourceSource: wiki.path,
        altText: wiki.alt,
        wiki: true,
        ...(wiki.width === undefined ? {} : { width: wiki.width }),
      });
      continue;
    }
    const url = image.getChild("URL");
    if (!url) continue;
    const markers = image.getChildren("LinkMark");
    const alt = { from: markers[0].to, to: markers[1].from };
    const angle = doc.sliceString(url.from, url.from + 1) === "<";
    const destination = {
      from: url.from + (angle ? 1 : 0),
      to: url.to - (angle ? 1 : 0),
    };
    const title = image.getChild("LinkTitle");
    images.push({
      block,
      syntax,
      destination,
      alt,
      title: title ? { from: title.from, to: title.to } : null,
      resourceSource: decodeString(
        doc.sliceString(destination.from, destination.to),
      ),
      altText: decodeString(doc.sliceString(alt.from, alt.to)),
    });
  }
  return { doc, tree, images };
}

export function imageSourceSelection(
  index: ImageSourceIndex,
  image: number,
): EditorSelection {
  const { from, to } = index.images[image].destination;
  return EditorSelection.single(from, to);
}
