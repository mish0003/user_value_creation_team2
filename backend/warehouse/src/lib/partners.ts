// Addresses of the partner services that the warehouse calls.
// contracts.md: read base URLs from environment variables, never hard-code them.
// The fallbacks are the local ports from contracts.md, for running without Docker.
export function getPrintingUrl(): string {
  return process.env.PRINTING_URL || 'http://localhost:3004/api';
}

export function getControlTowerUrl(): string {
  return process.env.CONTROLTOWER_URL || 'http://localhost:3006/api';
}
