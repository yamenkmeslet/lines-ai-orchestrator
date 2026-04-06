/**
 * Detect Anthropic API failures that indicate billing, credits, or access issues
 * (safe to retry with another provider). Narrow matching to avoid swallowing
 * unrelated model/content errors.
 */

export function isAnthropicAvailabilityError(err: unknown): boolean {
  if (err == null || typeof err !== 'object') return false;
  const e = err as {
    status?: number;
    message?: string;
    error?: { message?: string; type?: string };
  };
  const msg = `${e.message ?? ''} ${e.error?.message ?? ''} ${e.error?.type ?? ''}`.toLowerCase();
  const status = e.status;

  if (status === 401 || status === 402) return true;
  if (status === 403 && /permission|billing|credit|payment|account/i.test(msg)) return true;
  if (status === 429 && /(credit|billing|quota|rate|capacity|limit)/i.test(msg)) return true;

  if (
    /insufficient[_\s]*fund|payment_required|billing|credit|balance|quota|exceeded|not\s+active|invalid_api_key/i.test(
      msg
    )
  ) {
    return true;
  }

  return false;
}
