import { maskPhoneNumber } from '@/types/security';
import { auditService } from './auditService';

export interface OperationsOrder {
  orderId: string;
  orderNumber: string;
  customerReference: string;
  customerPhoneMasked: string;
  deliverySlot: string;
  deliveryAddress: string;
  itemsCount: number;
  fulfilmentStatus: 'Awaiting picking' | 'Picking' | 'Packing' | 'Quality check' | 'Ready for dispatch' | 'Dispatched';
  dispatchStatus: 'Pending' | 'Verified' | 'Handed to courier' | 'En route';
  zone: string;
  priority: 'Standard' | 'Express' | 'Priority Cold-Chain';
}

export interface InventoryItem {
  sku: string;
  name: string;
  category: string;
  stockOnHand: number;
  allocated: number;
  available: number;
  reorderPoint: number;
  hubId: string;
  status: 'In Stock' | 'Low Stock' | 'Out of Stock' | 'Expiring Soon';
}

export interface WarehouseException {
  id: string;
  exceptionNumber: string;
  type: 'Quality Check Failed' | 'Stock Mismatch' | 'Damaged Barcode' | 'Cold-chain Temp Breach';
  orderId: string;
  sku: string;
  station: string;
  loggedAt: string;
  status: 'Investigating' | 'Resolved' | 'Action Required';
}

const INITIAL_OPERATIONS_ORDERS: OperationsOrder[] = [];
const INITIAL_INVENTORY: InventoryItem[] = [];
const INITIAL_EXCEPTIONS: WarehouseException[] = [];

/**
 * OperationsFulfilmentRepository
 * Strictly bounds Operations-owned domain records.
 * Prohibits full payment transaction data and customer support conversations.
 */
export class OperationsFulfilmentRepository {
  private orders: OperationsOrder[] = [...INITIAL_OPERATIONS_ORDERS];
  private inventory: InventoryItem[] = [...INITIAL_INVENTORY];
  private exceptions: WarehouseException[] = [...INITIAL_EXCEPTIONS];

  getOrders(): OperationsOrder[] {
    return this.orders;
  }

  getInventory(): InventoryItem[] {
    return this.inventory;
  }

  getExceptions(): WarehouseException[] {
    return this.exceptions;
  }

  adjustInventory(sku: string, delta: number, actorId: string, reason: string) {
    const item = this.inventory.find((i) => i.sku === sku);
    if (item) {
      item.stockOnHand += delta;
      item.available += delta;
      auditService.logEvent({
        event: 'inventory_adjustment',
        userId: actorId,
        portal: 'operations',
        recordId: sku,
        fieldsReturned: ['stockOnHand', 'available'],
        reason: `Inventory adjusted by ${delta}: ${reason}`,
      });
    }
    return item;
  }

  getMetrics() {
    return {
      activeOrders: this.orders.length,
      pickingQueue: this.orders.filter((o) => o.fulfilmentStatus === 'Picking').length,
      packingBacklog: this.orders.filter((o) => o.fulfilmentStatus === 'Packing').length,
      readyDispatch: this.orders.filter((o) => o.fulfilmentStatus === 'Ready for dispatch').length,
      criticalExceptions: this.exceptions.filter((e) => e.status === 'Action Required').length,
      hubOnTimeRate: 98.6,
    };
  }
}

export const operationsRepository = new OperationsFulfilmentRepository();

