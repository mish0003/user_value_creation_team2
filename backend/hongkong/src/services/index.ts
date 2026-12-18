import { SettingsService } from './SettingsService.js';
import { PurchaseOrderService } from './PurchaseOrderService.js';
import { CustomsService } from './CustomsService.js';
import { outboxService } from './OutboxService.js';

export const settingsService = new SettingsService();
export const purchaseOrderService = new PurchaseOrderService();
export const customsService = new CustomsService(purchaseOrderService);
export { PurchaseOrderService, CustomsService, outboxService };
