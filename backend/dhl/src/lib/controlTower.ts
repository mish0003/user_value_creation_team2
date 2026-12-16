export function getControlTowerUrl(): string {
  return (process.env.CONTROLTOWER_URL || 'http://localhost:3006').replace(/\/$/, '');
}
