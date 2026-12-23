import { ApiRequestError } from '../../lib/api';
export const field =
  'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500';
export const secondary =
  'min-h-11 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50';
export const primary =
  'min-h-11 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50';
export function problem(error: unknown) {
  if (error instanceof ApiRequestError) {
    switch (error.status) {
      case 401:
      case 403:
        return 'Your access has changed. Ask an administrator for help.';
      case 404:
        return 'This draft is unavailable. Return to the directory.';
      case 409:
        return 'The draft or a selection changed. Reopen the latest version and reselect changed records.';
      case 400:
        return 'Check the customer, items, quantities, selling units and prices.';
      case 503:
        return 'Draft sales storage is unavailable. Ask an administrator to check setup.';
    }
  }
  return 'Request could not be completed. Check the connection and retry.';
}
