// Addresses of the partner services that printing calls.
// contracts.md: read base URLs from environment variables, never hard-code them.
// The fallbacks are the local ports from contracts.md, for running without Docker.
export function getDhlUrl(): string {
  return process.env.DHL_URL || 'http://localhost:3005/api';
}

export function getControlTowerUrl(): string {
  return process.env.CONTROLTOWER_URL || 'http://localhost:3006/api';
}

// Where DHL picks up the printed products (pickup_address in POST /bookings).
// Demo address of the PRINTZ print shop, to be confirmed with the client.
export const PRINT_SHOP_ADDRESS = {
  recipient_name: 'PRINTZ print shop',
  street: 'Printweg',
  house_number: '1',
  postal_code: '4381 AA',
  city: 'Vlissingen',
  country: 'NL',
};
