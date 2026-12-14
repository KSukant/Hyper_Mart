"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";


export interface AdminNotification {
  id: string;
  title: string;
  message: string;
  timestamp: string;
  severity: "critical" | "high" | "medium" | "info";
  href: string;
  read: boolean;
}

export interface OperationalSettings {
  freeDeliveryThreshold: number;
  autoRefundWindowDays: number;
  returnWindowDays: number;
  autoApproveDeliveredRefunds: boolean;
  requireApprovalHighValueRefunds: boolean;
  highValueThreshold: number;
}

export interface AdminToast {
  id: string;
  title: string;
  description?: string;
  type?: "success" | "info" | "warning" | "error";
}


export const INITIAL_NOTIFICATIONS: AdminNotification[] = [
  {
    id: "notif-1",
    title: "5 orders at delivery risk",
    message: "Orders may miss expected 2-hour window in Chennai FC.",
    timestamp: "10 mins ago",
    severity: "critical",
    href: "/portal/exceptions",
    read: false,
  },
  {
    id: "notif-2",
    title: "High-value refund awaiting sign-off",
    message: "Refund #RF-99012 for ₹2,499 requires Super Admin approval.",
    timestamp: "24 mins ago",
    severity: "high",
    href: "/portal/refund-processing",
    read: false,
  },
  {
    id: "notif-3",
    title: "Stock Alert: Tide Laundry Detergent 1kg",
    message: "Only 8 units remaining at Main WH. Reorder level: 50.",
    timestamp: "1 hour ago",
    severity: "high",
    href: "/portal/inventory/alerts",
    read: false,
  },
  {
    id: "notif-4",
    title: "ZenSound Z5 SKU submitted for review",
    message: "New audio product awaiting regulatory and brand QA.",
    timestamp: "3 hours ago",
    severity: "info",
    href: "/admin/approvals",
    read: true,
  },
];

interface AdminState {
  activeFacility: "Coimbatore DC" | "Chennai FC" | "All Facilities";
  currentFacility: "Coimbatore DC" | "Chennai FC" | "All Facilities";
  sidebarCollapsed: boolean;
  notifications: AdminNotification[];
  settings: OperationalSettings;
  searchOpen: boolean;
  toasts: AdminToast[];

  // Actions
  setActiveFacility: (facility: "Coimbatore DC" | "Chennai FC" | "All Facilities") => void;
  setFacility: (facility: "Coimbatore DC" | "Chennai FC" | "All Facilities") => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  markNotificationAsRead: (id: string) => void;
  markAllNotificationsAsRead: () => void;
  updateSettings: (settings: Partial<OperationalSettings>) => void;
  setSearchOpen: (open: boolean) => void;
  addToast: (toast: Omit<AdminToast, "id">) => void;
  removeToast: (id: string) => void;
}

export const useAdminStore = create<AdminState>()(
  persist(
    (set) => ({
      activeFacility: "Coimbatore DC",
      currentFacility: "Coimbatore DC",
      sidebarCollapsed: false,
      notifications: INITIAL_NOTIFICATIONS,
      settings: {
        freeDeliveryThreshold: 499,
        autoRefundWindowDays: 5,
        returnWindowDays: 7,
        autoApproveDeliveredRefunds: true,
        requireApprovalHighValueRefunds: true,
        highValueThreshold: 5000,
      },
      searchOpen: false,
      toasts: [],

      setActiveFacility: (facility) => set({ activeFacility: facility, currentFacility: facility }),
      setFacility: (facility) => set({ activeFacility: facility, currentFacility: facility }),
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
      toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      markNotificationAsRead: (id) =>
        set((state) => ({
          notifications: state.notifications.map((n) =>
            n.id === id ? { ...n, read: true } : n
          ),
        })),
      markAllNotificationsAsRead: () =>
        set((state) => ({
          notifications: state.notifications.map((n) => ({ ...n, read: true })),
        })),
      updateSettings: (newSettings) =>
        set((state) => ({
          settings: { ...state.settings, ...newSettings },
        })),
      setSearchOpen: (open) => set({ searchOpen: open }),
      addToast: (toast) => {
        const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        set((state) => ({
          toasts: [...state.toasts, { ...toast, id }],
        }));
        // Auto-remove after 4 seconds
        setTimeout(() => {
          set((state) => ({
            toasts: state.toasts.filter((t) => t.id !== id),
          }));
        }, 4000);
      },
      removeToast: (id) =>
        set((state) => ({
          toasts: state.toasts.filter((t) => t.id !== id),
        })),
    }),
    {
      name: "hypermart-admin-store",
    }
  )
);
