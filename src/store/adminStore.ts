import { create } from "zustand";
import { persist } from "zustand/middleware";
import { jsonStorage, throttledLocalStorage } from "./persistStorage";

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: "super_admin" | "operations_manager" | "warehouse_manager" | "catalogue_editor" | "support_agent" | "restricted_operator";
  roleLabel: string;
  avatarText: string;
  twoFactorEnabled: boolean;
  lastLogin: string;
  allowedPortals: string[];
}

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

import { STAFF, ROLES } from "@/lib/staff";

let toastSeq = 0;

export const ADMIN_USERS: AdminUser[] = STAFF.map((s) => {
  const portal = ROLES[s.role].portal;
  return {
    id: s.employeeId,
    name: s.name,
    email: `${s.employeeId.toLowerCase()}@hypermart.local`,
    role:
      portal === "admin"
        ? "super_admin"
        : portal === "operations"
        ? "operations_manager"
        : portal === "warehouse"
        ? "warehouse_manager"
        : portal === "support"
        ? "support_agent"
        : "restricted_operator",
    roleLabel: ROLES[s.role].label,
    avatarText: s.name
      .split(" ")
      .map((x) => x[0])
      .join("")
      .slice(0, 2)
      .toUpperCase(),
    twoFactorEnabled: true,
    lastLogin: "—",
    allowedPortals: [portal],
  };
});

export const INITIAL_NOTIFICATIONS: AdminNotification[] = [];

interface AdminState {
  currentUser: AdminUser;
  activeFacility: "Coimbatore DC" | "Chennai FC" | "All Facilities";
  currentFacility: "Coimbatore DC" | "Chennai FC" | "All Facilities";
  currentRole: string;
  sidebarCollapsed: boolean;
  notifications: AdminNotification[];
  settings: OperationalSettings;
  searchOpen: boolean;
  toasts: AdminToast[];

  // Actions
  setCurrentUser: (user: AdminUser) => void;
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
      currentUser: ADMIN_USERS[0], // Default: Priya S.
      activeFacility: "Coimbatore DC",
      currentFacility: "Coimbatore DC",
      currentRole: "operations_manager",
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

      setCurrentUser: (user) => set({ currentUser: user, currentRole: user.role }),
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
        toastSeq += 1;
        const id = `toast-${Date.now()}-${toastSeq}`;
        set((state) => ({
          toasts: [...state.toasts, { ...toast, id }],
        }));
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
      version: 2,
      migrate: () => ({
        currentUser: ADMIN_USERS[0],
        activeFacility: "Coimbatore DC" as const,
        currentFacility: "Coimbatore DC" as const,
        currentRole: ADMIN_USERS[0].role,
        sidebarCollapsed: false,
        notifications: [],
        settings: {
          freeDeliveryThreshold: 499,
          autoRefundWindowDays: 5,
          returnWindowDays: 7,
          autoApproveDeliveredRefunds: true,
          requireApprovalHighValueRefunds: true,
          highValueThreshold: 5000,
        },
        searchOpen: false,
      }),
      storage: jsonStorage(throttledLocalStorage(250)),
      partialize: ({ toasts: _toasts, ...rest }) => rest,
    }
  )
);
