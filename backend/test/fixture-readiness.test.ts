import { expect, it } from 'vitest';
import { Session } from '../src/modules/auth/model.js';

// Deliberately no suite-specific setup. Even a fast file that never writes a
// session must start after the model's automatic collection/index work finishes.
it('has both session indexes before the first fixture request', async () => {
  const indexes = await Session.collection.indexes();
  expect(indexes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ key: { userId: 1, expiresAt: 1 } }),
      expect.objectContaining({ key: { expiresAt: 1 }, expireAfterSeconds: 0 }),
    ]),
  );
});
