import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  ROLES,
  checkCredentials,
  findStaff,
  isStaffPortal,
  registerRemoteStaff,
  roleHome,
  safeNext,
  type SignInResult,
  type StaffMember,
  type StaffOverrides,
  type StaffPortal,
  type StaffRole,
} from "@/lib/staff";
import { isApiDataSource } from "@/lib/api/http";
import {
  changeStaffPasswordApi,
  confirmStaffTotpApi,
  fetchStaffMeApi,
  loginStaffApi,
  logoutStaffApi,
  setupStaffTotpApi,
  verifyStaffTotpApi,
  type StaffApiProfile,
} from "@/lib/api/staffAuth";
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

/** A password was accepted but the authenticator step is still open (Tier 1). */
export interface PendingTotp {
  portal: StaffPortal;
  employeeId: string;
  /** First sign-in: the account has no authenticator yet, so a QR code is shown. */
  setupRequired: boolean;
  qrSvg?: string;
  secretKey?: string;
  secretMasked?: string;
  next?: string | null;
}

export interface PendingPasswordChange {
  portal: StaffPortal;
  employeeId: string;
  tier: number;
  currentCredential: string;
  totpRequired: boolean;
  totpSetupRequired: boolean;
  next?: string | null;
}

export type ApiSignInResult =
  | { ok: true; staff: StaffMember; redirect: string }
  | { ok: true; pending: PendingTotp }
  | { ok: true; passwordChange: PendingPasswordChange }
  | { ok: false; error: string; code?: string };

/** Things that hold the previous user's data (caches, streams) register here to be cleared on sign-out. */
const signOutHooks: Array<() => void> = [];
export function onStaffSignOut(fn: () => void): void {
  signOutHooks.push(fn);
}

interface StaffSessionState {
  /** One session per portal. Signing in to one never signs you in to another. */
  sessions: Partial<Record<StaffPortal, StaffSession>>;
  /** Admin edits (role change, switched off) layered over the STAFF list. */
  overrides: StaffOverrides;
  notice: SignOutNotice | null;
  hydrated: boolean;
  /** Backend profile + permission list of the signed-in member (api mode; never persisted). */
  profiles: Partial<Record<StaffPortal, StaffApiProfile>>;
  pendingTotp: PendingTotp | null;
  pendingPasswordChange: PendingPasswordChange | null;
  /** True once api mode has asked the backend who is signed in. */
  apiRestored: boolean;

  signIn: (portal: StaffPortal, employeeId: string, pin: string, next?: string | null) => SignInResult;
  signOut: (portal: StaffPortal, notice?: string) => void;
  signInApi: (portal: StaffPortal, employeeId: string, credential: string, next?: string | null) => Promise<ApiSignInResult>;
  completePasswordChangeApi: (newCredential: string) => Promise<ApiSignInResult>;
  completeTotpApi: (code: string) => Promise<ApiSignInResult>;
  clearPendingLogin: () => void;
  restoreApi: () => Promise<void>;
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
      profiles: {},
      pendingTotp: null,
      pendingPasswordChange: null,
      apiRestored: !isApiDataSource(),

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
        const profiles = { ...get().profiles };
        delete profiles[portal];
        set({ sessions, profiles, notice: notice ? { portal, message: notice } : null });
        if (isApiDataSource()) {
          // One backend cookie serves every staff portal in this browser, so signing out ends it.
          void logoutStaffApi();
          set({ sessions: {}, profiles: {}, pendingTotp: null, pendingPasswordChange: null });
          signOutHooks.forEach((fn) => fn());
        }
      },

      clearPendingLogin: () => set({ pendingTotp: null, pendingPasswordChange: null }),

      signInApi: async (portal, employeeId, credential, next) => {
        ensureHydrated();
        const res = await loginStaffApi(portal, employeeId, credential);
        if (!res.ok) return { ok: false, error: res.error.message, code: res.error.code };
        const { profile, totpRequired, totpSetupRequired } = res.data;
        if (profile.mustChangeSecret) {
          const passwordChange: PendingPasswordChange = {
            portal,
            employeeId: profile.employeeId,
            tier: profile.tier,
            currentCredential: credential,
            totpRequired,
            totpSetupRequired,
            next,
          };
          set({ pendingPasswordChange: passwordChange, pendingTotp: null });
          return { ok: true, passwordChange };
        }
        if (totpRequired || totpSetupRequired) {
          let setup: { qrSvg?: string; secretKey?: string; secretMasked?: string } = {};
          if (totpSetupRequired) {
            const sr = await setupStaffTotpApi();
            if (!sr.ok) return { ok: false, error: sr.error.message, code: sr.error.code };
            setup = {
              qrSvg: sr.data.qrSvg,
              secretKey: sr.data.secretKey,
              secretMasked: sr.data.secretMasked,
            };
          }
          const pending: PendingTotp = {
            portal,
            employeeId: profile.employeeId,
            setupRequired: totpSetupRequired,
            ...setup,
            next,
          };
          set({ pendingTotp: pending, pendingPasswordChange: null });
          return { ok: true, pending };
        }
        set({ pendingPasswordChange: null, pendingTotp: null });
        return finishApiSignIn(next);
      },

      completePasswordChangeApi: async (newCredential) => {
        const pwPending = get().pendingPasswordChange;
        if (!pwPending) return { ok: false, error: "Sign in again." };
        const ch = await changeStaffPasswordApi(pwPending.currentCredential, newCredential);
        if (!ch.ok) return { ok: false, error: ch.error.message, code: ch.error.code };
        set({ pendingPasswordChange: null });
        if (pwPending.totpRequired || pwPending.totpSetupRequired) {
          let setup: { qrSvg?: string; secretKey?: string; secretMasked?: string } = {};
          if (pwPending.totpSetupRequired) {
            const sr = await setupStaffTotpApi();
            if (!sr.ok) return { ok: false, error: sr.error.message, code: sr.error.code };
            setup = {
              qrSvg: sr.data.qrSvg,
              secretKey: sr.data.secretKey,
              secretMasked: sr.data.secretMasked,
            };
          }
          const pending: PendingTotp = {
            portal: pwPending.portal,
            employeeId: pwPending.employeeId,
            setupRequired: pwPending.totpSetupRequired,
            ...setup,
            next: pwPending.next,
          };
          set({ pendingTotp: pending });
          return { ok: true, pending };
        }
        return finishApiSignIn(pwPending.next);
      },

      completeTotpApi: async (code) => {
        const pending = get().pendingTotp;
        if (!pending) return { ok: false, error: "Sign in again." };
        const res = pending.setupRequired ? await confirmStaffTotpApi(code) : await verifyStaffTotpApi(code);
        if (!res.ok) return { ok: false, error: res.error.message, code: res.error.code };
        set({ pendingTotp: null });
        return finishApiSignIn(pending.next);
      },

      restoreApi: async () => {
        if (!isApiDataSource()) return;
        const res = await fetchStaffMeApi();
        if (res.ok && res.data && res.data.totpVerified) {
          applyApiProfile(res.data);
        } else if (res.ok) {
          // No (complete) staff session on the server: anything saved locally is stale.
          set({ sessions: {}, profiles: {}, pendingTotp: null });
        }
        // On a network error keep what is saved; the next request decides.
        set({ apiRestored: true });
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

/**
 * Make the backend's view of the signed-in member the local one: role and name come from the server,
 * and only that member's portal is signed in (the backend keeps a single staff cookie per browser).
 */
function applyApiProfile(profile: StaffApiProfile): StaffMember | null {
  const role = profile.roleCode as StaffRole;
  if (!(role in ROLES)) return null;
  const portal: StaffPortal = isStaffPortal(profile.portal) ? profile.portal : ROLES[role].portal;
  const known = findStaff(profile.employeeId);
  if (!known) {
    registerRemoteStaff({
      employeeId: profile.employeeId,
      name: profile.name,
      role,
      active: true,
      warehouseId: profile.warehouseCode ?? undefined,
    });
  }
  const state = useStaffSession.getState();
  state._setOverride(profile.employeeId, { role, active: true });
  useStaffSession.setState({
    sessions: { [portal]: { employeeId: profile.employeeId, portal, signedInAt: new Date().toISOString() } },
    profiles: { [portal]: profile },
    notice: null,
  });
  return findStaff(profile.employeeId, useStaffSession.getState().overrides) ?? null;
}

async function finishApiSignIn(next?: string | null): Promise<ApiSignInResult> {
  const me = await fetchStaffMeApi();
  if (!me.ok) return { ok: false, error: me.error.message, code: me.error.code };
  if (!me.data) return { ok: false, error: "Sign-in did not complete. Try again." };
  const staff = applyApiProfile(me.data);
  if (!staff) return { ok: false, error: "This account's role is not supported here." };
  return { ok: true, staff, redirect: safeNext(staff.role, next) ?? roleHome(staff.role) };
}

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

/** The backend's permission list for the signed-in member of a portal (api mode only). */
export function useStaffPermissions(portal: StaffPortal | null | undefined): Record<string, string> | null {
  return useStaffSession((s) => (portal ? (s.profiles[portal]?.permissions ?? null) : null));
}

/**
 * Whether the signed-in member may do something, by backend permission code. In local mode there is
 * no permission list, so this is true and the existing role checks apply. In api mode it follows
 * the server's list, so buttons the backend would refuse can be hidden or disabled.
 */
export function useCan(portal: StaffPortal | null | undefined, code: string | string[]): boolean {
  const perms = useStaffPermissions(portal);
  if (!isApiDataSource()) return true;
  if (!perms) return false;
  return (Array.isArray(code) ? code : [code]).some((c) => c in perms);
}

/** Non-hook version for store actions. */
export function canNow(portal: StaffPortal, code: string): boolean {
  if (!isApiDataSource()) return true;
  return code in (useStaffSession.getState().profiles[portal]?.permissions ?? {});
}
