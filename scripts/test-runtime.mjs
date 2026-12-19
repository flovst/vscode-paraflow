import fs from 'node:fs/promises';
import path from 'node:path';

export async function vscodeExecutable(runtime) {
  if (process.env.PARAFLOW_CODE_EXE) return process.env.PARAFLOW_CODE_EXE;
  const file = path.resolve(runtime, '..', 'config.local.json');
  const json = await fs.readFile(file, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return '{}';
  });
  const config = JSON.parse(json.replace(/^\uFEFF/, ''));
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error(`Expected a JSON object in ${file}`);
  }
  if (config.vscodeExecutable) return config.vscodeExecutable;
  return path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Microsoft VS Code', 'Code.exe');
}
