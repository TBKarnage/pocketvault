import { PatchError, crc32Uint32, formatCrc32, readU32LE } from './crc32';

/**
 * Applies a UPS (`UPS1`) patch strictly in memory with source/target/patch CRC32 checks.
 */
export function applyUpsPatch(source: Uint8Array, patch: Uint8Array): Uint8Array {
  if (patch.length < 18) {
    throw new PatchError('INVALID_PATCH', 'UPS patch file is too small or corrupted.');
  }

  const header = String.fromCharCode(patch[0], patch[1], patch[2], patch[3]);
  if (header !== 'UPS1') {
    throw new PatchError('INVALID_PATCH', 'Invalid UPS header (expected "UPS1").');
  }

  const footerStart = patch.length - 12;
  const expectedSourceCrc = readU32LE(patch, footerStart);
  const expectedTargetCrc = readU32LE(patch, footerStart + 4);
  const expectedPatchCrc = readU32LE(patch, footerStart + 8);

  const actualPatchCrc = crc32Uint32(patch, patch.length - 4);
  if (actualPatchCrc !== expectedPatchCrc) {
    throw new PatchError(
      'INVALID_PATCH',
      `UPS patch file checksum mismatch (expected ${formatCrc32(expectedPatchCrc)}, got ${formatCrc32(actualPatchCrc)}).`,
    );
  }

  const actualSourceCrc = crc32Uint32(source);
  if (actualSourceCrc !== expectedSourceCrc) {
    throw new PatchError(
      'CHECKSUM_MISMATCH',
      `Base ROM revision mismatch! This UPS patch expects CRC32 ${formatCrc32(expectedSourceCrc)}, but your base ROM has CRC32 ${formatCrc32(actualSourceCrc)}.`,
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

  if (source.length !== sourceSize) {
    throw new PatchError(
      'CHECKSUM_MISMATCH',
      `Base ROM size mismatch: UPS patch expects ${sourceSize.toLocaleString()} bytes, got ${source.length.toLocaleString()} bytes.`,
    );
  }

  const target = new Uint8Array(targetSize);
  target.set(source.subarray(0, Math.min(source.length, targetSize)));

  let outPos = 0;
  while (offset < footerStart) {
    const skip = readVarInt();
    outPos += skip;

    while (offset < footerStart) {
      const xorByte = patch[offset++];
      if (xorByte === 0x00) {
        outPos++;
        break;
      }
      if (outPos < targetSize) {
        const srcByte = outPos < source.length ? source[outPos] : 0;
        target[outPos] = srcByte ^ xorByte;
      }
      outPos++;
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
