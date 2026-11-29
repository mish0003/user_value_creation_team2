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

// Login is not built yet: every order is placed by the demo customer Fiona (B2C), as agreed for the prototype
export const DEMO_CUSTOMER = {
  email: 'fiona@example.com',
  firstName: 'Fiona',
  lastName: 'de Vries',
  accountType: 'personal',
  customerType: 'B2C',
} as const;
