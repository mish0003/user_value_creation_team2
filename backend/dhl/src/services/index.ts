import { ShipmentService } from './ShipmentService.js';
import { OutboxService, outboxService } from './OutboxService.js';

export const shipmentService = new ShipmentService();
export { ShipmentService, OutboxService, outboxService };
