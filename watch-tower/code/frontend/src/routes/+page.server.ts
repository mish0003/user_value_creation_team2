import { env } from '$env/dynamic/private';
import { loadOrders } from '$lib/server/orders';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ fetch }) =>
  loadOrders(fetch, env.CONTROLTOWER_API_URL ?? 'http://localhost:3006/api');
