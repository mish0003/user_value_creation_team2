// Control tower roles (CT-21): an operator follows orders and alerts, a supervisor also manages stock levels.
// There is no control tower login (US-CT-26 was dropped), so the control tower sends the role it was set to.
// This demonstrates the rule; it is not real security.
export const ROLES = ['operator', 'supervisor'] as const;

export type Role = (typeof ROLES)[number];

// Business rule (US-CT-04): only a supervisor may change the reorder point and reorder quantity
export function canChangeReorderSettings(role: string): boolean {
  return role === 'supervisor';
}
