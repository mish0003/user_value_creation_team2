// US-CT-04: the two control tower roles (CT-21). Control tower login (US-CT-26) was dropped,
// so the user picks a role on the page and the browser remembers it. This demonstrates the
// supervisor-only rule; the warehouse checks the role again (403 for an operator). It is not real security.
export type Role = 'operator' | 'supervisor';

export const ROLE_LABELS: Record<Role, string> = { operator: 'Operator', supervisor: 'Supervisor' };

const ROLE_STORAGE_KEY = 'controltower.role';

type RoleStorage = Pick<Storage, 'getItem' | 'setItem'>;

// Browser storage can be missing or blocked (e.g. private windows); then the role is simply not remembered
function browserStorage(): RoleStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

// Anything that is not exactly 'supervisor' counts as an operator, so nobody becomes a supervisor by accident
export function parseRole(value: unknown): Role {
  return value === 'supervisor' ? 'supervisor' : 'operator';
}

export function loadRole(storage: RoleStorage | null = browserStorage()): Role {
  try {
    return parseRole(storage?.getItem(ROLE_STORAGE_KEY));
  } catch {
    return 'operator';
  }
}

export function saveRole(role: Role, storage: RoleStorage | null = browserStorage()): void {
  try {
    storage?.setItem(ROLE_STORAGE_KEY, role);
  } catch {
    // Not remembered; the page still uses the chosen role until it is reloaded
  }
}

// Business rule (US-CT-04): only users with the supervisor role can change the reorder point and quantity
export function canChangeReorderSettings(role: Role): boolean {
  return role === 'supervisor';
}
