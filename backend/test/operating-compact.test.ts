import { it } from 'vitest';
import { verifyDecisions } from './signed-operations.js';

it(
  'opens only the signed compact directory and requires fresh action-bound decisions',
  () => verifyDecisions('compact'),
  process.env.IMS_OPERATING_BROWSER === '1' ? 180000 : 30000,
);
