import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { pricingDay } from '@ims/shared';

// Each duty has its own isolated browser session, even for the same fictional person.
export async function rehearse(browser, origin, actors, stage) {
  const { credentials, keys, a, b, itemId, account } = actors;
  const sessions = new Map();
  async function call(duty, path, body, expected = 200, extra = {}) {
    const { context, token } = sessions.get(duty);
    stage(duty + ' ' + path.replace(/[a-f0-9]{24}/g, 'record'));
    const r = await context.request.fetch(origin + '/api/v1' + path, {
      method: body ? 'POST' : 'GET',
      headers: { origin, ...(token ? { authorization: 'Bearer ' + token } : {}), ...extra },
      data: body,
      maxRedirects: 0,
    });
    stage(duty + ' ' + path.replace(/[a-f0-9]{24}/g, 'record') + ' HTTP ' + r.status());
    assert.ok([expected].flat().includes(r.status()));
    const payload = await r.json();
    return r.ok() ? payload.data : payload.error;
  }
  async function login(duty) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      serviceWorkers: 'block',
    });
    const handle = { context };
    sessions.set(duty, handle);
    handle.token = (await call(duty, '/auth/login', credentials[duty])).accessToken;
    assert.ok(handle.token);
  }
  const board = '/purchase-orders/responsibilities',
    grants = '/purchase-orders/enrollment';
  async function decide(duty, path, command, negative = false) {
    const {
      details: { challenge },
    } = await call(duty, path, command, 403);
    const parsed = JSON.parse(challenge);
    assert.deepEqual(parsed.command, command);
    const proof = (key) => ({ issuedAt: parsed.issuedAt, signature: keys[key].sign(challenge) });
    if (negative) await call(duty, path, { command, proof: proof('coordinator') }, 403);
    await call(duty, path, { command, proof: proof(duty) });
  }
  await login('coordinator');
  await login('accessReviewer');
  await decide('coordinator', board, {
    action: 'propose',
    version: 1,
    mode: 'compact',
    buyer: account('buyer'),
    orderReviewer: account('orderReviewer'),
    warehouse: a,
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
  });
  await decide('accessReviewer', board, { action: 'approve', version: 2 }, true);
  for (const duty of ['buyer', 'orderReviewer']) {
    const target = { userId: account(duty), policyVersion: 3 };
    await decide('coordinator', grants, {
      ...target,
      action: 'request',
      duty: duty === 'buyer' ? 'Buyer' : 'Independent Reviewer',
      version: 0,
      warehouseId: a,
    });
    await decide('accessReviewer', grants, { ...target, action: 'approve', version: 1 });
  }
  for (const duty of [
    'catalogue',
    'buyer',
    'orderReviewer',
    'clerk',
    'stockReviewer',
    'receiver',
    'inspector',
    'admin',
  ])
    await login(duty);
  const worker = 'clerk',
    checker = 'stockReviewer',
    inv = '/inventory',
    po = '/purchase-orders',
    gr = '/goods-received-notes';
  await call('admin', inv + '/balances', undefined, 403);
  await call('catalogue', inv + '/opening-stock', {}, 403);
  const supplier = await call(
    'catalogue',
    '/suppliers',
    { name: 'Fictional supplies', supportedCurrencies: ['KES'] },
    201,
  );
  const source = (number) => ({ number, type: 'PILOT', id: randomUUID() });
  const { id } = await call(
    worker,
    inv + '/opening-stock',
    { itemId, locationId: a, quantity: '4', unitCost: 805, sourceDoc: source('OPEN') },
    201,
  );
  const path = inv + '/requests/' + id;
  await call(worker, path + '/approve', {}, 403);
  await call(checker, path + '/approve', {});
  await call(checker, path + '/post', {}, 201);
  const updated = async (url) => (await call('catalogue', inv + url)).updatedAt;
  const draft = {
    warehouseId: a,
    warehouseUpdatedAt: await updated('/locations/' + a),
    supplierId: supplier.id,
    supplierUpdatedAt: supplier.updatedAt,
    currency: 'KES',
    expectedDate: pricingDay(new Date(Date.now() + 86400000)),
    lines: [
      {
        itemId,
        itemUpdatedAt: await updated('/items/' + itemId),
        quantity: '1',
        unit: 'BOX',
        unitPrice: '100',
        discount: '0',
        tax: '0',
      },
    ],
  };
  const create = (who, url, draft, status = 201) =>
    call(who, url, { action: 'create', requestId: randomUUID(), draft }, status);
  const action = (who, url, action, version, status = 200, extra = {}) =>
    call(who, url + '/actions', { action, version, requestId: randomUUID(), ...extra }, status);
  await create(
    'buyer',
    po,
    { ...draft, warehouseId: b, warehouseUpdatedAt: await updated('/locations/' + b) },
    403,
  );
  const order = po + '/' + (await create('buyer', po, draft)).order.id;
  await action('buyer', order, 'submit', 1);
  await action('buyer', order, 'approve', 2, 403);
  const o = (await action('orderReviewer', order, 'approve', 2)).order;
  const note = await create('receiver', gr, {
    order: { orderId: o.id, warehouseId: o.warehouse.id, revision: o.revision, version: o.version },
    progressVersion: 0,
    deliveryDate: pricingDay(new Date()),
    deliveryNote: randomUUID(),
    acceptedOnly: true,
    lines: [{ lineIndex: 0, quantity: '0.4', inBase: false, batch: null, serials: [] }],
  });
  assert.ok(!Object.hasOwn(note, 'totalCents'));
  const receipt = gr + '/' + note.id;
  await action('receiver', receipt, 'submit', 1);
  await action('receiver', receipt, 'post', 2, 403, { confirmEligibleNet: true });
  const posted = await action('inspector', receipt, 'post', 2, 200, { confirmEligibleNet: true });
  assert.equal(posted.totalCents, 4000);
  await call('receiver', receipt + '/export', {}, 403);
  assert.equal((await call('inspector', receipt + '/reconcile', {})).ok, true);
  const move = {
    itemId,
    fromLocationId: a,
    toLocationId: b,
    quantity: '5',
    sourceDoc: source('MOVE'),
  };
  const key = { 'Idempotency-Key': randomUUID() };
  const transfer = () => call(worker, inv + '/transfers', move, 201, key);
  assert.equal((await transfer()).movements[0].totalCost, 4220);
  assert.equal((await transfer()).replayed, true);
  const result = await call(worker, inv + '/reconciliation');
  assert.deepEqual(result.differences, []);
  assert.equal(result.checked, 2);
  return {
    sessions,
    suspend: async () => {
      // Refresh rotates the browser login. Confirm the current sessions still work
      // immediately before suspension, rather than testing already expired tokens.
      for (const duty of ['catalogue', 'clerk', 'accessReviewer']) {
        const session = sessions.get(duty);
        const response = await session.context.request.post(origin + '/api/v1/auth/refresh', {
          headers: { origin },
          maxRedirects: 0,
        });
        assert.equal(response.status(), 200);
        const current = (await response.json()).data.accessToken;
        assert.ok(current && current !== session.token);
        session.token = current;
      }
      await call('catalogue', '/suppliers');
      await call(worker, inv + '/balances');
      await call('accessReviewer', board);
      await call('accessReviewer', board, { action: 'suspend', version: 3 });
      await call('catalogue', '/suppliers', undefined, 401);
      await call(worker, inv + '/balances', undefined, [401, 403]);
      for (const duty of ['catalogue', 'clerk']) {
        const denied = await sessions
          .get(duty)
          .context.request.post(origin + '/api/v1/auth/refresh', {
            headers: { origin },
            maxRedirects: 0,
          });
        assert.equal(denied.status(), 401);
      }
    },
  };
}
