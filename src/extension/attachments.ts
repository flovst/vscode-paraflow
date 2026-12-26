import { lstat, mkdir, open, unlink } from 'node:fs/promises';
import { join, posix, resolve, sep } from 'node:path';
import type { AttachmentInput } from '../shared/attachments';
import { attachmentDirectory, attachmentName, defaults, relativeHref, type AttachmentLayout } from './attachment-paths';

const image = /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i;
type Create = (leaf: string, data: Uint8Array) => Promise<boolean>;

export async function storeAttachments(note: string, files: readonly AttachmentInput[], paste: boolean,
  now: Date, layout: AttachmentLayout, directory: string, create: Create) {
  const links: string[] = [], errors: string[] = [];
  for (const file of files) {
    try {
      const filename = attachmentName(note, file.name, file.type, paste, now, layout.fileName);
      const { name, ext } = posix.parse(filename);
      let leaf = filename;
      for (let i = 1; !await create(leaf, new Uint8Array(file.data)); i++) leaf = name + ' ' + i + ext;
      const isImage = image.test(leaf);
      const label = (isImage ? posix.parse(leaf).name : leaf).replace(/[[\]\\*_`]/g, '\\$&');
      links.push((isImage ? '!' : '') + '[' + label + '](' + relativeHref(note, posix.join(directory, leaf)) + ')');
    } catch (error) {
      errors.push(file.name + ' · ' + (error instanceof Error ? error.message : String(error)));
    }
  }
  return { markdown: links.join('\n'), errors };
}

export async function saveAttachments(path: string, files: readonly AttachmentInput[], paste: boolean,
  now = new Date(), layout = defaults) {
  const normalize = (value: string) => resolve(value).split(sep).join('/');
  const note = normalize(path);
  const root = layout.root ? normalize(layout.root) : posix.dirname(note);
  const directory = attachmentDirectory(note, { ...layout, root: layout.root && root }, now);
  let cursor = root;
  for (const segment of posix.relative(root, directory).split('/').filter(Boolean)) {
    cursor = join(cursor, segment);
    try { await mkdir(cursor); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !(await lstat(cursor)).isDirectory()) throw error;
    }
  }
  return storeAttachments(note, files, paste, now, layout, directory, async (leaf, data) => {
    const target = join(directory, leaf);
    let file;
    try { file = await open(target, 'wx'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw error;
    }
    try {
      await file.writeFile(data);
      await file.close();
      return true;
    } catch (error) {
      await file.close().catch(() => {});
      await unlink(target).catch(() => {});
      throw error;
    }
  });
}
