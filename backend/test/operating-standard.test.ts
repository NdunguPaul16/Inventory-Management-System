import { it } from 'vitest';
import { verifyDecisions } from './signed-operations.js';

it(
  'opens only the signed standard directory and requires fresh action-bound decisions',
  () => verifyDecisions('standard'),
  30000,
);
