import { OrderService } from './OrderService.js';
import { EventService } from './EventService.js';

export const orderService = new OrderService();
export const eventService = new EventService();
export { OrderService, EventService };
