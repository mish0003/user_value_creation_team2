// An error that we expect and want to show to the caller with a clear HTTP status and code
// (contracts.md, section 2: errors use the HTTP status plus an "error" section).
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    // Optional extra information for the caller, e.g. the po_number of a duplicate purchase order
    public readonly details?: Record<string, unknown>[],
  ) {
    super(message);
  }
}
