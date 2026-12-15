import {
  cities,
  warehouses,
  pincodes,
  deliverySlots,
} from "@/mocks/geo";
import type { WarehouseFacility, CourierPartner } from "@/types/warehouse";
import type { RescheduleSlot } from "@/types/delivery";

export {
  cities,
  warehouses,
  pincodes,
  deliverySlots,
};

export const WAREHOUSE_FACILITIES: (WarehouseFacility & { active: boolean })[] = [
  {
    id: "wh-cbe-01",
    name: "HyperMart Coimbatore Central Fulfillment Center",
    code: "CBE-DC-01",
    city: "Coimbatore, Tamil Nadu",
    timezone: "IST (UTC+5:30)",
    docks: 8,
    totalAisles: 24,
    active: true,
  },
  {
    id: "wh-kochi-01",
    name: "HyperMart Kochi Central Fulfillment Center",
    code: "KCH-DC-01",
    city: "Kochi, Kerala",
    timezone: "IST (UTC+5:30)",
    docks: 8,
    totalAisles: 24,
    active: false,
  },
  {
    id: "wh-blr-01",
    name: "HyperMart Bengaluru East Mega Hub",
    code: "BLR-DC-04",
    city: "Whitefield, Bengaluru",
    timezone: "IST (UTC+5:30)",
    docks: 12,
    totalAisles: 36,
    active: false,
  },
  {
    id: "wh-che-01",
    name: "HyperMart Chennai Ambattur Hub",
    code: "CHE-DC-01",
    city: "Chennai, Tamil Nadu",
    timezone: "IST (UTC+5:30)",
    docks: 10,
    totalAisles: 28,
    active: false,
  },
];

export const MASTER_COURIER_PARTNERS: CourierPartner[] = [
  {
    id: "cp-hyperlocal",
    name: "HyperMart Express Dedicated Fleet",
    code: "HM-FLEET",
    logo: "⚡",
    contactPerson: "Santosh Gowda",
    contactPhone: "+91 98450 11928",
    activeShipments: 0,
    onTimeRate: 100,
    avgTransitHours: 0,
    slaBreaches: 0,
    status: "active",
    docksAssigned: ["Dock 01", "Dock 02"],
  },
  {
    id: "cp-bluedart",
    name: "BlueDart Aviation & Express",
    code: "BLUEDART",
    logo: "✈️",
    contactPerson: "Ravi Chandran",
    contactPhone: "+91 98410 44290",
    activeShipments: 0,
    onTimeRate: 100,
    avgTransitHours: 0,
    slaBreaches: 0,
    status: "active",
    docksAssigned: ["Dock 03"],
  },
  {
    id: "cp-delhivery",
    name: "Delhivery Surface Logistics",
    code: "DELHIVERY",
    logo: "🚚",
    contactPerson: "Praveen Nair",
    contactPhone: "+91 94470 88219",
    activeShipments: 0,
    onTimeRate: 100,
    avgTransitHours: 0,
    slaBreaches: 0,
    status: "active",
    docksAssigned: ["Dock 04", "Dock 05"],
  },
];

export const RESCHEDULE_SLOTS: RescheduleSlot[] = deliverySlots.slice(0, 4).map((slot, index) => ({
  id: slot.id,
  label: slot.sameDayAllowed ? "Today" : "Tomorrow",
  timeRange: slot.label,
  tag: index === 0 ? "Soonest" : undefined,
}));
