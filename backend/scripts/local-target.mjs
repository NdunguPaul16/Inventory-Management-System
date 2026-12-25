import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { guard } from './local-diagnostics.mjs';

// The external manifest includes a private random nonce. Pin all bytes before using any field.
const expected = '210d4f3d61fada8eacf749fac2d404d4b23942a3167b89e89be2dd1c64dd4408';
const guidance =
  'LOCAL_PROFILE — verified operator profile unavailable. Stop and review the approved target privately.';

export function verifyProfile(bytes) {
  guard(createHash('sha256').update(bytes).digest('hex') === expected, guidance);
  return Object.freeze(JSON.parse(bytes.toString('utf8')));
}

let verified;
export function localTarget() {
  if (!verified) {
    try {
      verified = verifyProfile(
        readFileSync(
          join(process.env.LOCALAPPDATA, 'InventoryInc', 'approved-target-f3ab5166fa2fd7eb.json'),
        ),
      );
    } catch {
      guard(false, guidance);
    }
  }
  return verified;
}
