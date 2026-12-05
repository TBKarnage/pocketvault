import { PatchError, crc32Uint32, formatCrc32, readU32LE } from './crc32';

/**
 * Applies a BPS (`BPS1`) patch strictly in memory with full CRC32 verification
 * of source ROM, patch integrity, and patched target ROM.
 */
export function applyBpsPatch(source: Uint8Array, patch: Uint8Array): Uint8Array {
  if (patch.length < 19) {
    throw new PatchError('INVALID_PATCH', 'BPS patch file is too small or corrupted.');
  }

  const header = String.fromCharCode(patch[0], patch[1], patch[2], patch[3]);
  if (header !== 'BPS1') {
    throw new PatchError('INVALID_PATCH', 'Invalid BPS header (expected "BPS1").');
  }

  // Footer contains 3 little-endian uint32 CRC32s: source, target, patch
  const footerStart = patch.length - 12;
  const expectedSourceCrc = readU32LE(patch, footerStart);
  const expectedTargetCrc = readU32LE(patch, footerStart + 4);
  const expectedPatchCrc = readU32LE(patch, footerStart + 8);

  const actualPatchCrc = crc32Uint32(patch, patch.length - 4);
  if (actualPatchCrc !== expectedPatchCrc) {
    throw new PatchError(
      'INVALID_PATCH',
      `BPS patch file checksum failed (expected ${formatCrc32(expectedPatchCrc)}, got ${formatCrc32(actualPatchCrc)}). The patch file itself may be corrupted.`,
    );
  }

  const actualSourceCrc = crc32Uint32(source);
  if (actualSourceCrc !== expectedSourceCrc) {
    throw new PatchError(
      'CHECKSUM_MISMATCH',
      `Base ROM revision mismatch! This BPS patch expects a base ROM with CRC32 ${formatCrc32(expectedSourceCrc)}, but your ROM has CRC32 ${formatCrc32(actualSourceCrc)}. Check that you have the matching region/revision (e.g. USA Rev 0 vs Rev 1).`,
      formatCrc32(expectedSourceCrc),
      formatCrc32(actualSourceCrc),
    );
  }

  let offset = 4;
  const readVarInt = (): number => {
    let data = 0;
    let shift = 1;
    while (offset < footerStart) {
      const x = patch[offset++];
      data += (x & 0x7f) * shift;
      if (x & 0x80) break;
      shift *= 128;
      data += shift;
    }
    return data;
  };

  const sourceSize = readVarInt();
  const targetSize = readVarInt();
  const metadataSize = readVarInt();
  offset += metadataSize;

  if (source.length !== sourceSize) {
    throw new PatchError(
      'CHECKSUM_MISMATCH',
      `Base ROM size mismatch: patch expects ${sourceSize.toLocaleString()} bytes, but your ROM is ${source.length.toLocaleString()} bytes.`,
    );
  }

  const target = new Uint8Array(targetSize);
  let outputOffset = 0;
  let sourceRelativeOffset = 0;
  let targetRelativeOffset = 0;

  while (offset < footerStart) {
    const data = readVarInt();
    const command = data & 3;
    const length = (data >>> 2) + 1;

    if (command === 0) {
      // SourceRead
      for (let i = 0; i < length; i++) {
        target[outputOffset] = source[outputOffset] ?? 0;
        outputOffset++;
      }
    } else if (command === 1) {
      // TargetRead
      for (let i = 0; i < length; i++) {
        target[outputOffset++] = patch[offset++];
      }
    } else if (command === 2) {
      // SourceCopy
      const rel = readVarInt();
      sourceRelativeOffset += (rel & 1 ? -1 : 1) * (rel >>> 1);
      for (let i = 0; i < length; i++) {
        target[outputOffset++] = source[sourceRelativeOffset++] ?? 0;
      }
    } else {
      // TargetCopy
      const rel = readVarInt();
      targetRelativeOffset += (rel & 1 ? -1 : 1) * (rel >>> 1);
      for (let i = 0; i < length; i++) {
        target[outputOffset++] = target[targetRelativeOffset++] ?? 0;
      }
    }
  }

  const actualTargetCrc = crc32Uint32(target);
  if (actualTargetCrc !== expectedTargetCrc) {
    throw new PatchError(
      'CHECKSUM_MISMATCH',
      `Patched ROM verification failed (expected target CRC32 ${formatCrc32(expectedTargetCrc)}, got ${formatCrc32(actualTargetCrc)}).`,
      formatCrc32(expectedTargetCrc),
      formatCrc32(actualTargetCrc),
    );
  }

  return target;
}
