// Addresses of the partner services that the web shop calls, including /api.
// contracts.md: read base URLs from environment variables, never hard-code them.
// The fallbacks are the local ports from contracts.md, for running without Docker.
function baseUrl(variable: string, fallback: string): string {
  return (process.env[variable] || fallback).replace(/\/$/, '');
}

export function getWarehouseUrl(): string {
  return baseUrl('WAREHOUSE_URL', 'http://localhost:3002/api');
}

export function getPrintingUrl(): string {
  return baseUrl('PRINTING_URL', 'http://localhost:3004/api');
}

export function getControlTowerUrl(): string {
  return baseUrl('CONTROLTOWER_URL', 'http://localhost:3006/api');
}

// Where printing downloads customer photos: the web shop's own uploads endpoint as the other services
// reach it (contracts.md, section 5.6). Inside Docker this is http://webshop:3001/api/uploads.
export function getPhotoBaseUrl(): string {
  return baseUrl('PHOTO_BASE_URL', 'http://localhost:3001/api/uploads');
}
