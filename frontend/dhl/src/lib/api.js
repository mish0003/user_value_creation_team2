// All requests go through the API gateway, e.g. api('/warehouse/cars')
export const GATEWAY_URL = import.meta.env.VITE_GATEWAY_URL || 'http://localhost:3000';

/** @param {string} path @param {RequestInit} [options] */
export async function api(path, options = {}) {
  const res = await fetch(`${GATEWAY_URL}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error?.message || `${res.status} ${res.statusText}`);
  }
  return data;
}
