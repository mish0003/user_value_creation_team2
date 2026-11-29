// An error that we expect and want to show to the caller with a clear HTTP status and code
// (contracts.md, section 2: errors use the HTTP status plus an "error" section).
// "details" is optional, e.g. the shortage per SKU for 409 INSUFFICIENT_STOCK.
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown[],
  ) {
    super(message);
  }
}
