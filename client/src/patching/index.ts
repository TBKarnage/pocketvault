import type { PatchFormat } from '@shared/systems.config';
import { applyIpsPatch } from './ips';
import { applyBpsPatch } from './bps';
import { applyUpsPatch } from './ups';
import { applyXdeltaPatch } from './xdelta';
import { PatchError } from './crc32';

export { PatchError };

/**
 * Applies a ROM patch (IPS, BPS, UPS, or xdelta/VCDIFF) strictly in browser memory
 * without ever mutating the read-only `/roms` source.
 */
export function applyRomPatch(
  baseRom: Uint8Array,
  patchBytes: Uint8Array,
  format: PatchFormat,
): Uint8Array {
  switch (format) {
    case 'ips':
      return applyIpsPatch(baseRom, patchBytes);
    case 'bps':
      return applyBpsPatch(baseRom, patchBytes);
    case 'ups':
      return applyUpsPatch(baseRom, patchBytes);
    case 'xdelta':
      return applyXdeltaPatch(baseRom, patchBytes);
    default:
      throw new PatchError('INVALID_PATCH', `Unsupported patch format: ${String(format)}`);
  }
}
