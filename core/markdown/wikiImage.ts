import { decodeString } from "micromark-util-decode-string";

export interface WikiImageEmbed {
  readonly path: string;
  readonly alt: string;
  readonly destination: { readonly from: number; readonly to: number };
  readonly width?: number;
}

const imageExtension = /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/iu;

export function parseWikiImageEmbed(
  source: string,
  from: number,
  tableCell = false,
): WikiImageEmbed | undefined {
  const match = /^!\[\[([^[\]|\r\n]+?)(?:(\\?\|)([0-9]+))?\]\]$/.exec(source);
  if (!match || (match[2] === "\\|" && !tableCell)) return undefined;
  const rawPath = match[1];
  const path = decodeString(rawPath.trim());
  const file = path.split("#", 1)[0];
  if (!imageExtension.test(file)) return undefined;
  const width = match[3] === undefined ? undefined : Number(match[3]);
  if (width !== undefined && (width < 1 || width > 0x7fff_ffff))
    return undefined;
  return {
    path,
    alt: file.slice(file.lastIndexOf("/") + 1),
    destination: {
      from: from + 3 + rawPath.length - rawPath.trimStart().length,
      to: from + 3 + rawPath.trimEnd().length,
    },
    ...(width === undefined ? {} : { width }),
  };
}
