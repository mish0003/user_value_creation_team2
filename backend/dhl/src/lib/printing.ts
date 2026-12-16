export function getPrintingUrl(): string {
  return (process.env.PRINTING_URL || 'http://localhost:3004').replace(/\/$/, '');
}
