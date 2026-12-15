"use client";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  checkCredentials,
  findStaff,
  type SignInResult,
  type StaffMember,
  type StaffOverrides,
  type StaffPortal,
  type StaffRole,
} from "@/lib/staff";
import { jsonStorage } from "./persistStorage";

export interface StaffSession {
  employeeId: string;
  portal: StaffPortal;
  signedInAt: string;
}

/** A message shown on the login page after a forced sign-out (e.g. account switched off). */
export interface SignOutNotice {
  portal: StaffPortal;
  message: string;
}

interface StaffSessionState {
  /** One session per portal. Signing in to one never signs you in to another. */
  sessions: Partial<Record<StaffPortal, StaffSession>>;
  /** Admin edits (role change, switched off) layered over the STAFF list. */
  overrides: StaffOverrides;
  notice: SignOutNotice | null;
  hydrated: boolean;

  signIn: (portal: StaffPortal, employeeId: string, pin: string, next?: string | null) => SignInResult;
  signOut: (portal: StaffPortal, notice?: string) => void;
  clearNotice: () => void;
  /** Low-level: used by the hub store, which checks the admin permission and writes the audit log. */
  _setOverride: (employeeId: string, patch: { role?: StaffRole; active?: boolean }) => void;
  _resetOverrides: () => void;
}

/** Never write before this tab has read saved sessions (localStorage rehydrate is synchronous). */
function ensureHydrated() {
  if (!useStaffSession.persist.hasHydrated()) void useStaffSession.persist.rehydrate();
}

export const useStaffSession = create<StaffSessionState>()(
  persist(
    (set, get) => ({
      sessions: {},
      overrides: {},
      notice: null,
      hydrated: false,

      signIn: (portal, employeeId, pin, next) => {
        ensureHydrated();
        const res = checkCredentials(portal, employeeId, pin, get().overrides, next);
        if (res.ok) {
          set({
            sessions: {
              ...get().sessions,
              [portal]: { employeeId: res.staff.employeeId, portal, signedInAt: new Date().toISOString() },
            },
            notice: null,
          });
        }
        return res;
      },

      signOut: (portal, notice) => {
        ensureHydrated();
        const sessions = { ...get().sessions };
        delete sessions[portal];
        set({ sessions, notice: notice ? { portal, message: notice } : null });
      },

      clearNotice: () => set({ notice: null }),

      _setOverride: (employeeId, patch) =>
        set({ overrides: { ...get().overrides, [employeeId]: { ...get().overrides[employeeId], ...patch } } }),

      _resetOverrides: () => set({ overrides: {} }),
    }),
    {
      name: "hm-staff",
      version: 1,
      storage: jsonStorage(),
      skipHydration: true,
      partialize: (s) => ({ sessions: s.sessions, overrides: s.overrides, notice: s.notice }),
      onRehydrateStorage: () => () => {
        useStaffSession.setState({ hydrated: true });
      },
    },
  ),
);

/** The signed-in staff member for a portal, with admin edits applied (live). */
export function useStaffMember(portal: StaffPortal | null | undefined): StaffMember | null {
  const employeeId = useStaffSession((s) => (portal ? s.sessions[portal]?.employeeId : undefined));
  const override = useStaffSession((s) => (employeeId ? s.overrides[employeeId] : undefined));
  if (!employeeId) return null;
  return findStaff(employeeId, override ? { [employeeId]: override } : {}) ?? null;
}

/** Non-hook version for store actions. */
export function currentStaff(portal: StaffPortal): StaffMember | null {
  const { sessions, overrides } = useStaffSession.getState();
  const id = sessions[portal]?.employeeId;
  return id ? findStaff(id, overrides) ?? null : null;
}
