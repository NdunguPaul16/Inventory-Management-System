import { useState } from 'react';
import type { Signed } from './decision';
export function DecisionProof<T>({
  pending,
  command,
  send,
  cancel,
}: {
  pending: { message: string; issuedAt: number };
  command: T;
  send: (signed: Signed<T>) => void;
  cancel: () => void;
}) {
  const [signature, setSignature] = useState('');
  const valid = /^[A-Za-z0-9+/]{86}==$/.test(signature.trim());
  return (
    <form
      className="w-full min-w-0 space-y-3 rounded-xl border border-blue-200 bg-white p-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid)
          send({ command, proof: { issuedAt: pending.issuedAt, signature: signature.trim() } });
      }}
    >
      <h2 className="font-semibold" role="status">
        Verify this decision
      </h2>
      <p>
        Nothing has changed yet. Check the action and account on your independent verifier. Sign the
        exact request within one minute. Cancel if it differs or expires.
      </p>
      <label className="block">
        Private verification request
        <textarea
          className="block w-full rounded-lg border p-2"
          readOnly
          rows={3}
          value={pending.message}
          onFocus={(e) => e.currentTarget.select()}
        />
      </label>
      <label className="block">
        One-time signature
        <input
          className="block w-full rounded-lg border p-2"
          type="password"
          autoComplete="off"
          value={signature}
          onChange={(e) => setSignature(e.target.value)}
        />
      </label>
      <p>
        Use only the signature returned by your verifier. Never enter a password or private key
        here.
      </p>
      <button
        type="submit"
        disabled={!valid}
        className="rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white disabled:opacity-50"
      >
        Verify and submit
      </button>
      <button type="button" onClick={cancel} className="ml-2 p-3 underline">
        Cancel verification
      </button>
    </form>
  );
}
