import type {
  DeliveryPartner,
  Route,
  DeliveryTask,
  CodSettlement,
  ReturnTask,
  DeliveryException,
  DeliveryNotification,
  UrgentItem,
  RescheduleSlot,
} from '@/types/delivery';
import { RESCHEDULE_SLOTS as MASTER_RESCHEDULE_SLOTS } from '@/data/locations';
import { STAFF, ROLES } from '@/lib/staff';

const dp = STAFF.find((s) => ROLES[s.role].portal === 'delivery');

export const MOCK_PARTNER: DeliveryPartner = {
  id: dp?.employeeId ?? 'DL-501',
  name: dp?.name ?? 'Delivery Partner',
  firstName: (dp?.name ?? 'Delivery').split(' ')[0],
  avatarUrl: '',
  phone: '—',
  status: 'online',
  rating: 0,
  employeeId: dp?.employeeId ?? 'DL-501',
  hubId: 'wh-cbe-01',
  hubName: 'Coimbatore Hub',
};

export const MOCK_ROUTE: Route = {
  id: 'NO-ROUTE',
  shift: 'Active shift',
  hub: 'Coimbatore Hub',
  city: 'Coimbatore',
  date: new Date().toISOString().slice(0, 10),
  status: 'planned',
  totalStops: 0,
  completedStops: 0,
  delayedStops: 0,
  totalDistanceKm: 0,
  estimatedDurationMin: 0,
  totalCodExpected: 0,
  codCollected: 0,
  estimatedCompletion: '—',
};

export const MOCK_TASKS: DeliveryTask[] = [];
export const MOCK_URGENT_ITEMS: UrgentItem[] = [];

export const MOCK_COD_SETTLEMENT: CodSettlement = {
  id: '',
  routeId: '',
  date: '',
  status: 'open',
  handoverLocation: 'Warehouse Finance Desk',
  handoverAddress: '—',
  supervisorName: '—',
  supervisorTitle: 'Finance Verification',
  depositBagNumber: '',
  expectedCash: 0,
  actualCash: 0,
  variance: 0,
  transactions: [],
};

export const MOCK_RETURNS: ReturnTask[] = [];

export const MOCK_EXCEPTION: DeliveryException = {
  id: '',
  orderId: '',
  taskId: '',
  category: 'customer',
  title: 'No exception selected',
  description: '',
  contactAttempts: [],
  gpsLat: 0,
  gpsLng: 0,
  gpsAddress: '',
  evidenceTime: '',
  photos: [],
  status: 'pending',
  createdAt: '',
};

export const RESCHEDULE_SLOTS: RescheduleSlot[] = MASTER_RESCHEDULE_SLOTS;
export const MOCK_NOTIFICATIONS: DeliveryNotification[] = [];
export const ROUTE_STOPS: DeliveryTask[] = [];
