import { PurchaseOrderService } from './PurchaseOrderService.js';
import { DispatchService } from './DispatchService.js';

export const purchaseOrderService = new PurchaseOrderService();
export const dispatchService = new DispatchService();
export { PurchaseOrderService, DispatchService };
