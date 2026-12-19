import { create } from "zustand";

type PendingAction = () => void | Promise<void>;

interface SignInModalState {
  open: boolean;
  reason: string | null;
  pendingAction: PendingAction | null;
  openSignInModal: (opts?: { reason?: string; onSuccess?: PendingAction }) => void;
  closeSignInModal: () => void;
  consumePendingAction: () => PendingAction | null;
}

export const useSignInModal = create<SignInModalState>((set, get) => ({
  open: false,
  reason: null,
  pendingAction: null,
  openSignInModal: (opts) =>
    set({
      open: true,
      reason: opts?.reason ?? null,
      pendingAction: opts?.onSuccess ?? null,
    }),
  closeSignInModal: () =>
    set({
      open: false,
      reason: null,
      pendingAction: null,
    }),
  consumePendingAction: () => {
    const fn = get().pendingAction;
    set({ pendingAction: null });
    return fn;
  },
}));
