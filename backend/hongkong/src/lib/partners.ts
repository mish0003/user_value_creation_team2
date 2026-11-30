// Addresses of the partner services that Hong Kong calls.
// contracts.md: read base URLs from environment variables, never hard-code them.
// The fallback is the local port from contracts.md, for running without Docker.
export function getControlTowerUrl(): string {
  return process.env.CONTROLTOWER_URL || 'http://localhost:3006/api';
}
