import { PatchError } from './crc32';

/**
 * Applies an IPS or IPS32 patch to a base ROM strictly in memory.
 */
export function applyIpsPatch(source: Uint8Array, patch: Uint8Array): Uint8Array {
  if (patch.length < 8) {
    throw new PatchError('INVALID_PATCH', 'IPS patch file is truncated or too small.');
  }

  const header = String.fromCharCode(patch[0], patch[1], patch[2], patch[3], patch[4]);
  const isIps32 = header === 'IPS32';
  if (header !== 'PATCH' && !isIps32) {
    throw new PatchError('INVALID_PATCH', 'Invalid IPS header (expected "PATCH" or "IPS32").');
  }

  const offsetBytes = isIps32 ? 4 : 3;
  const eofMarker = isIps32 ? 0x45454f46 : 0x454f46; // 'EEOF' or 'EOF'

  // First pass: determine required output size
  let pos = 5;
  let maxSize = source.length;
  let truncateSize: number | null = null;

  interface Record {
    offset: number;
    rle: boolean;
    length: number;
    value?: number;
    dataOffset?: number;
  }
  const records: Record[] = [];

  while (pos + offsetBytes <= patch.length) {
    let offset = 0;
    for (let i = 0; i < offsetBytes; i++) {
      offset = (offset << 8) | patch[pos + i];
    }
    offset = offset >>> 0;
    pos += offsetBytes;

    if (offset === eofMarker) {
      // Optional 3-byte truncation length after EOF
      if (pos + offsetBytes <= patch.length) {
        let trunc = 0;
        for (let i = 0; i < offsetBytes; i++) {
          trunc = (trunc << 8) | patch[pos + i];
        }
        truncateSize = trunc >>> 0;
      }
      break;
    }

    if (pos + 2 > patch.length) {
      throw new PatchError('INVALID_PATCH', 'Unexpected end of IPS patch record.');
    }
    const size = (patch[pos] << 8) | patch[pos + 1];
    pos += 2;

    if (size === 0) {
      // RLE record
      if (pos + 3 > patch.length) {
        throw new PatchError('INVALID_PATCH', 'Unexpected end of IPS RLE record.');
      }
      const rleSize = (patch[pos] << 8) | patch[pos + 1];
      const rleValue = patch[pos + 2];
      pos += 3;
      records.push({ offset, rle: true, length: rleSize, value: rleValue });
      if (offset + rleSize > maxSize) maxSize = offset + rleSize;
    } else {
      if (pos + size > patch.length) {
        throw new PatchError('INVALID_PATCH', 'Unexpected end of IPS data record.');
      }
      records.push({ offset, rle: false, length: size, dataOffset: pos });
      pos += size;
      if (offset + size > maxSize) maxSize = offset + size;
    }
  }

  const finalSize = truncateSize !== null ? truncateSize : maxSize;
  const output = new Uint8Array(finalSize);
  output.set(source.subarray(0, Math.min(source.length, finalSize)));

  for (const rec of records) {
    if (rec.offset >= finalSize) continue;
    const writeLen = Math.min(rec.length, finalSize - rec.offset);
    if (rec.rle) {
      output.fill(rec.value!, rec.offset, rec.offset + writeLen);
    } else {
      output.set(patch.subarray(rec.dataOffset!, rec.dataOffset! + writeLen), rec.offset);
    }
  }

  return output;
}
