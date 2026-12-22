// Addresses of the partner services that the warehouse calls.
// contracts.md: read base URLs from environment variables, never hard-code them.
// The fallbacks are the local ports from contracts.md, for running without Docker.
export function getControlTowerUrl(): string {
  return process.env.CONTROLTOWER_URL || 'http://localhost:3006/api';
}

export function getDhlUrl(): string {
  return process.env.DHL_URL || 'http://localhost:3005/api';
}

export function getHongKongUrl(): string {
  return process.env.HONGKONG_URL || 'http://localhost:3003/api';
}
