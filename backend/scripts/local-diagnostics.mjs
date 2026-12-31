// Only fixed operator guidance belongs here. Never include an exception, namespace or record.
class PreflightStop extends Error {}

export function guard(condition, guidance) {
  if (!condition) throw new PreflightStop(guidance);
}

export async function checkedRead(guidance, read) {
  try {
    return await read();
  } catch (error) {
    if (error instanceof PreflightStop) throw error;
    throw new PreflightStop(guidance, { cause: error });
  }
}

export function safeReason(error) {
  return error instanceof PreflightStop
    ? error.message
    : 'Unexpected failure. Review the indicated step locally.';
}
