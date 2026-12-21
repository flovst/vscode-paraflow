import { lstat, mkdir, open, unlink } from 'node:fs/promises';
import { join, parse } from 'node:path';
import type { AttachmentInput } from '../shared/attachments';

const image = /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i;
const stamp = (date: Date) => [
  date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds(),
].map((n, i) => String(n).padStart(i === 6 ? 3 : 2, '0')).join('');

function attachmentName(stem: string, file: AttachmentInput, paste: boolean, now: Date) {
  const { name, type } = file;
  if (paste && type.startsWith('image/') && (!name || /^image\.(?:png|bmp|jpe?g|webp)$/i.test(name))) {
    const ext = parse(name).ext || ({ 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/bmp': '.bmp' } as Record<string, string>)[type] || '.png';
    return stem + '-' + stamp(now) + ext;
  }
  if (!name || name === '.' || name === '..' || /[\\/\0\r\n:]/.test(name)) throw new Error('Invalid attachment filename');
  return name;
}

function link(folder: string, filename: string) {
  const escape = (path: string) => path.replace(/[\s%#?()<>[\]\\&]/gu, char => char === '(' ? '%28' : char === ')' ? '%29' : encodeURIComponent(char));
  const isImage = image.test(filename);
  const label = (isImage ? parse(filename).name : filename).replace(/[[\]\\*_`]/g, '\\$&');
  return (isImage ? '!' : '') + '[' + label + '](./' + escape(folder) + '/' + escape(filename) + ')';
}

async function createFile(directory: string, filename: string, data: ArrayBuffer) {
  const { name, ext } = parse(filename);
  for (let number = 0; ; number++) {
    const leaf = number ? name + ' ' + number + ext : filename;
    const path = join(directory, leaf);
    let file;
    try { file = await open(path, 'wx'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw error;
    }
    try {
      await file.writeFile(new Uint8Array(data));
      await file.close();
      return leaf;
    } catch (error) {
      await file.close().catch(() => {});
      await unlink(path).catch(() => {});
      throw error;
    }
  }
}

export async function saveAttachments(note: string, files: readonly AttachmentInput[], paste: boolean, now = new Date()) {
  const { dir, name } = parse(note);
  const folder = name + '.assets';
  const directory = join(dir, folder);
  try { await mkdir(directory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !(await lstat(directory)).isDirectory()) throw error;
  }
  const links: string[] = [], errors: string[] = [];
  for (const file of files) {
    try {
      const filename = attachmentName(name, file, paste, now);
      const leaf = await createFile(directory, filename, file.data);
      links.push(link(folder, leaf));
    } catch (error) {
      errors.push(file.name + ' · ' + (error instanceof Error ? error.message : String(error)));
    }
  }
  return { markdown: links.join('\n'), errors };
}
