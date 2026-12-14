"use client";
/** Who is signed in to each staff portal. Each portal has its own session, so one browser can be
 *  signed in to Support and Warehouse at the same time (handy for demos). Dummy auth: PIN 1234. */
import { create } from "zustand";
import { persist, createJSONStorage, type StateStorage } from "zustand/middleware";
import { ROLES, STAFF_PIN, type StaffMember, type StaffPortal } from "@/lib/staff";
import { useHub } from "./hub";

const safeStorage: StateStorage = {
  getItem: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  setItem: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  removeItem: (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

interface SessionState {
  sessions: Partial<Record<StaffPortal, string>>;
  hydrated: boolean;
  signIn: (portal: StaffPortal, employeeId: string, pin: string) => { ok: true; member: StaffMember } | { ok: false; error: string };
  signOut: (portal: StaffPortal) => void;
}

export const useStaffSession = create<SessionState>()(
  persist(
    (set, get) => ({
      sessions: {},
      hydrated: false,
      signIn: (portal, employeeId, pin) => {
        const member = useHub.getState().staff.find((s) => s.employeeId.toLowerCase() === employeeId.trim().toLowerCase());
        if (!member) return { ok: false, error: "No staff account with that employee ID." };
        if (!member.active) return { ok: false, error: "This account is switched off. Ask an admin." };
        if (ROLES[member.role].portal !== portal) return { ok: false, error: `${member.name} is a ${ROLES[member.role].label} and signs in to the ${ROLES[member.role].portal} portal.` };
        if (pin !== STAFF_PIN) return { ok: false, error: "Wrong PIN. The demo PIN is 1234." };
        set({ sessions: { ...get().sessions, [portal]: member.id } });
        return { ok: true, member };
      },
      signOut: (portal) => {
        const next = { ...get().sessions };
        delete next[portal];
        set({ sessions: next });
      },
    }),
    {
      name: "hm-staff-session",
      storage: createJSONStorage(() => safeStorage),
      skipHydration: true,
      partialize: ({ sessions }) => ({ sessions }),
    },
  ),
);

/** The signed-in staff member for a portal, read live from the hub (so role changes apply at once). */
export function useStaffUser(portal: StaffPortal): StaffMember | null {
  const id = useStaffSession((s) => s.sessions[portal]);
  const member = useHub((s) => s.staff.find((m) => m.id === id));
  return member && member.active && ROLES[member.role].portal === portal ? member : null;
}
