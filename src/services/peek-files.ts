import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { PluginRequests } from 'orca';

import { PEEK_MAX_FILES } from '../constants/peek.ts';
import { BYTES_PER_KIB } from '../constants/units.ts';
import { isFileUri } from '../utils/uri.ts';

const PEEK_MAX_KIB = 600;
const PEEK_MAX_BYTES = PEEK_MAX_KIB * BYTES_PER_KIB;

const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8');

async function readPeekFiles(uris: string[]): Promise<PluginRequests['phpantom.peek']['output']> {
  const files: { uri: string; text: string }[] = [];
  let total = 0;
  for (const uri of uris) {
    if (files.length >= PEEK_MAX_FILES) {
      break;
    }
    if (!isFileUri(uri)) {
      continue;
    }
    const path = fileURLToPath(uri);
    let text: string;
    try {
      // Why stat first: the URIs come from the frame and from PHPantom's answers; a FIFO or a device would never finish reading, and a huge file is refused unread.
      const info = await stat(path);
      if (!info.isFile()) {
        continue;
      }
      // Why go on: a smaller file after this one may still fit.
      if (total + info.size > PEEK_MAX_BYTES) {
        continue;
      }
      text = await readFile(path, 'utf8');
    } catch {
      continue;
    }
    // Why the JSON size too: quotes and line breaks grow when the answer is encoded.
    const size = bytes(text);
    if (total + size > PEEK_MAX_BYTES) {
      continue;
    }
    total += size;
    files.push({ text, uri });
  }
  return { files, omitted: uris.length - files.length };
}

export { PEEK_MAX_BYTES, bytes, readPeekFiles };
