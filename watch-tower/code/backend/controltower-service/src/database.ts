import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type OrderStatus =
  | 'received_reserved'
  | 'sent_to_print'
  | 'printed_ready'
  | 'in_transit'
  | 'delivered';

export interface OrderOverview {
  order_number: string;
  customer_type: 'B2C' | 'B2B';
  status: OrderStatus;
  open_exceptions: string[];
  promised_delivery_date: string;
  last_update_at: string;
  responsible_partner: string | null;
}

export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }

  const database = new DatabaseSync(path);
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS orders (
      order_number TEXT PRIMARY KEY,
      customer_type TEXT NOT NULL CHECK (customer_type IN ('B2C', 'B2B')),
      status TEXT NOT NULL CHECK (status IN (
        'received_reserved', 'sent_to_print', 'printed_ready', 'in_transit', 'delivered'
      )),
      open_exceptions TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(open_exceptions)),
      promised_delivery_date TEXT NOT NULL,
      last_update_at TEXT NOT NULL,
      responsible_partner TEXT
    );
  `);
  return database;
}

export function listOrders(database: DatabaseSync): OrderOverview[] {
  const rows = database.prepare(`
    SELECT order_number, customer_type, status, open_exceptions,
           promised_delivery_date, last_update_at, responsible_partner
    FROM orders
    ORDER BY last_update_at DESC, order_number ASC
  `).all();

  return rows.map((row) => ({
    order_number: row.order_number as string,
    customer_type: row.customer_type as OrderOverview['customer_type'],
    status: row.status as OrderStatus,
    open_exceptions: JSON.parse(row.open_exceptions as string) as string[],
    promised_delivery_date: row.promised_delivery_date as string,
    last_update_at: row.last_update_at as string,
    responsible_partner: row.responsible_partner as string | null
  }));
}
