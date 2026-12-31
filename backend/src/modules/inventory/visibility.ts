import { Types, type ClientSession } from 'mongoose';
import { AppError } from '../../lib/errors.js';
import { PostingRequest, StockMovement } from './engine/models.js';

export type StockSites = 'all' | readonly string[];
export type StockAssignment = (userId: string) => StockSites | undefined;
// The route has checked the requested sites. Recheck that exact authority in
// the transaction that changes stock, including retries and original makers.
export type OpeningCheck = {
  type: 'OPENING' | 'OPENING_BATCH';
  payload: unknown;
  actionId?: string;
  movementIds?: string[];
};
export type StockGuard = (
  session: ClientSession,
  makers?: readonly string[],
  opening?: OpeningCheck,
) => Promise<void>;

// Only the trusted application composition can provide scope. Never derive it from a role,
// a client-selected site, purchasing enrollment or a wildcard.
export function stockSites(assigned: StockSites | undefined): StockSites {
  if (assigned === 'all') return assigned;
  if (
    !Array.isArray(assigned) ||
    !assigned.length ||
    !assigned.every((id) => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id))
  )
    throw AppError.forbidden('Stock location access is required.');
  return assigned.map((id) => id.toLowerCase());
}
export function permits(sites: StockSites, id: unknown) {
  return sites === 'all' || (typeof id === 'string' && sites.includes(id.toLowerCase()));
}
export function checkSite(sites: StockSites, id: string) {
  if (!permits(sites, id)) throw AppError.forbidden('Stock location unavailable.');
}
export function siteFilter(sites: StockSites, selected?: string) {
  if (selected) {
    checkSite(sites, selected);
    return { locationId: selected };
  }
  return sites === 'all' ? {} : { locationId: { $in: [...sites] } };
}

// A transfer reversal affects every movement in the original posting.
export async function visibleMovement(sites: StockSites, id: unknown) {
  if (sites === 'all') return true;
  if (typeof id !== 'string' || !/^[a-f0-9]{24}$/i.test(id)) return false;
  const movement = await StockMovement.findById(id).select('locationId movementType').lean();
  if (!movement || !permits(sites, String(movement.locationId))) return false;
  if (!['TRANSFER_OUT', 'TRANSFER_IN'].includes(movement.movementType)) return true;
  const posting = await PostingRequest.findOne({ movementIds: movement._id })
    .select('movementIds')
    .lean();
  if (!posting || posting.movementIds.length < 2) return false;
  return (
    (await StockMovement.countDocuments({
      _id: { $in: posting.movementIds },
      ...siteFilter(sites),
    })) === posting.movementIds.length
  );
}

export async function visibleAction(sites: StockSites, payload: Record<string, unknown>) {
  if (sites === 'all') return true;
  if ('lines' in payload)
    return (
      Array.isArray(payload.lines) &&
      payload.lines.length > 0 &&
      payload.lines.every(
        (line: unknown) =>
          line &&
          typeof line === 'object' &&
          'locationId' in line &&
          permits(sites, line.locationId),
      )
    );
  if ('movementId' in payload) return visibleMovement(sites, payload.movementId);
  return permits(sites, payload.locationId);
}

// Positive projection also covers nested batch payloads, consumed slices, posting and replay.
// Preserve BSON identity and decimal values until Express serializes the response.
const operational = new Set(
  `
_id id itemId locationId actionNo actionType status payload requestedBy approvedBy approvedAt
rejectedBy rejectedAt rejectionReason postedBy postedAt movementIds createdAt updatedAt
quantity sourceDoc type number lineId receivedAt serialNumbers lines sku locationCode
direction reason movementId movementNo movementType batch layersConsumed layerId layerCreated
reversalOf originalQty remainingQty createdFromLayerId request posting movements replayed
countNo mode bookQuantity bookSerialNumbers bookVersion frozenAt frozenBy countedQuantity
countedSerialNumbers varianceQuantity countedAt countedBy item location code name
`
    .trim()
    .split(/\s+/),
);
function quantityFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(quantityFields);
  if (
    !value ||
    typeof value !== 'object' ||
    value instanceof Date ||
    value instanceof Types.ObjectId ||
    value instanceof Types.Decimal128
  )
    return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => operational.has(key))
      .map(([key, v]) => [key, quantityFields(v)]),
  );
}
export function stockResponse(permissions: readonly string[], data: unknown) {
  return permissions.includes('inventory.costs.read') ? data : quantityFields(data);
}
