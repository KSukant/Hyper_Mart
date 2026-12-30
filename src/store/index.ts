import { create } from "zustand";
import { persist, createJSONStorage, type StateStorage } from "zustand/middleware";
import type { CartItem, Order, SavedAddress } from "@/types";
import { DEFAULT_PINCODE } from "@/mocks";
import { getPincodeArea } from "@/lib/catalog";
import { useSignInModal } from "@/store/signInModal";
import { toast } from "@/components/ui/primitives";

/** localStorage that never throws (private mode, blocked storage…) */
const safeStorage: StateStorage = {
  getItem: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  setItem: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  removeItem: (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
const storage = createJSONStorage(() => safeStorage);

/* ── Location ── */
interface LocationState {
  pincode: string; cityId: string; warehouseId: string; recent: string[];
  setPincode: (pin: string) => { ok: boolean };
}
const def = getPincodeArea(DEFAULT_PINCODE);
export const useLocation = create<LocationState>()(persist((set, get) => ({
  pincode: DEFAULT_PINCODE, cityId: def.cityId!, warehouseId: def.warehouseId!, recent: [DEFAULT_PINCODE],
  setPincode: (pin) => {
    const a = getPincodeArea(pin);
    if (!a.serviceable || !a.cityId || !a.warehouseId) return { ok: false };
    set({ pincode: pin, cityId: a.cityId, warehouseId: a.warehouseId, recent: [pin, ...get().recent.filter((r) => r !== pin)].slice(0, 3) });
    return { ok: true };
  },
}), { name: "hm-location", storage, skipHydration: true }));

/* ── Member ── */
interface MemberState { isMember: boolean; setMember: (v: boolean) => void }
export const useMember = create<MemberState>()(persist((set) => ({
  isMember: false, setMember: (v) => set({ isMember: v }),
}), { name: "hm-member", storage, skipHydration: true }));

/* ── Cart ── */
export const lineKey = (i: Pick<CartItem, "productId" | "variantKey" | "grade" | "ripeness">) =>
  [i.productId, i.variantKey, i.grade ?? "", i.ripeness ?? ""].join("~");
interface CartState {
  items: CartItem[]; saved: CartItem[];
  add: (item: CartItem) => void; setQty: (key: string, qty: number) => void; setWeightGrams: (key: string, weightGrams: number) => void; remove: (key: string) => void;
  update: (key: string, patch: Partial<CartItem>) => void; saveForLater: (key: string) => void; moveToCart: (key: string) => void; removeSaved: (key: string) => void; clear: () => void;
}
export const useCart = create<CartState>()(persist((set, get) => ({
  items: [], saved: [],
  add: (item) => {
    if ((!useAuth.getState().customerId)) {
      useSignInModal.getState().openSignInModal({
        reason: "Sign in to add items to your cart",
        onSuccess: () => {
          get().add(item);
          toast("Added to cart", "/cart", "View cart");
        },
      });
      return;
    }
    const k = lineKey(item); const ex = get().items.find((i) => lineKey(i) === k);
    if (ex) {
      set({
        items: get().items.map((i) =>
          lineKey(i) === k
            ? item.weightGrams != null
              ? { ...i, qty: 1, weightGrams: (i.weightGrams ?? 0) + item.weightGrams }
              : { ...i, qty: +(i.qty + item.qty).toFixed(2) }
            : i
        ),
      });
    } else {
      set({ items: [...get().items, item] });
    }
    if ((useAuth.getState().customerId)) {
      const pin = useLocation.getState().pincode;
      void addCartItemApi(toSkuCode(item), item.qty, pin, item.weightGrams, {
        grade: item.grade,
        ripeness: item.ripeness,
        substitution: item.substitution,
      }).then((r) => {
        if (r.ok) set({ items: r.data });
      });
    }
  },
  setQty: (key, qty) => {
    const target = get().items.find((i) => lineKey(i) === key);
    if (target?.weightGrams != null) {
      const wg = qty <= 0 ? 0 : Math.round(qty * 1000);
      set({
        items:
          wg <= 0
            ? get().items.filter((i) => lineKey(i) !== key)
            : get().items.map((i) => (lineKey(i) === key ? { ...i, qty: 1, weightGrams: wg } : i)),
      });
      if ((useAuth.getState().customerId)) {
        const pin = useLocation.getState().pincode;
        const sku = toSkuCode(target);
        const op = wg <= 0 ? removeCartItemApi(sku) : updateCartItemApi(sku, 1, pin, wg);
        void op.then((r) => {
          if (r.ok) set({ items: r.data });
        });
      }
      return;
    }
    set({ items: qty <= 0 ? get().items.filter((i) => lineKey(i) !== key) : get().items.map((i) => (lineKey(i) === key ? { ...i, qty } : i)) });
    if ((useAuth.getState().customerId) && target) {
      const pin = useLocation.getState().pincode;
      const sku = toSkuCode(target);
      const op = qty <= 0 ? removeCartItemApi(sku) : updateCartItemApi(sku, qty, pin);
      void op.then((r) => {
        if (r.ok) set({ items: r.data });
      });
    }
  },
  setWeightGrams: (key, weightGrams) => {
    const target = get().items.find((i) => lineKey(i) === key);
    const wg = Math.round(weightGrams);
    set({
      items:
        wg <= 0
          ? get().items.filter((i) => lineKey(i) !== key)
          : get().items.map((i) => (lineKey(i) === key ? { ...i, qty: 1, weightGrams: wg } : i)),
    });
    if ((useAuth.getState().customerId) && target) {
      const pin = useLocation.getState().pincode;
      const sku = toSkuCode(target);
      const op = wg <= 0 ? removeCartItemApi(sku) : updateCartItemApi(sku, 1, pin, wg);
      void op.then((r) => {
        if (r.ok) set({ items: r.data });
      });
    }
  },
  remove: (key) => {
    const target = get().items.find((i) => lineKey(i) === key);
    set({ items: get().items.filter((i) => lineKey(i) !== key) });
    if ((useAuth.getState().customerId) && target) {
      void removeCartItemApi(toSkuCode(target)).then((r) => {
        if (r.ok) set({ items: r.data });
      });
    }
  },
  update: (key, patch) => {
    const prev = get().items.find((i) => lineKey(i) === key);
    const updated = get().items.map((i) => (lineKey(i) === key ? { ...i, ...patch } : i));
    const merged: CartItem[] = [];
    for (const item of updated) {
      const k = lineKey(item);
      const ex = merged.find((m) => lineKey(m) === k);
      if (ex) {
        ex.qty = +(ex.qty + item.qty).toFixed(2);
      } else {
        merged.push({ ...item });
      }
    }
    set({ items: merged });
    if (useAuth.getState().customerId && prev) {
      const nextItem = { ...prev, ...patch };
      const pin = useLocation.getState().pincode;
      void updateCartItemApi(
        toSkuCode(prev),
        nextItem.qty,
        pin,
        nextItem.weightGrams,
        {
          grade: nextItem.grade,
          ripeness: nextItem.ripeness,
          substitution: nextItem.substitution,
        }
      ).then((r) => {
        if (r.ok) set({ items: r.data });
      });
    }
  },
  saveForLater: (key) => {
    const it = get().items.find((i) => lineKey(i) === key);
    if (it) {
      set({
        items: get().items.filter((i) => lineKey(i) !== key),
        saved: [...get().saved.filter((s) => lineKey(s) !== key), it],
      });
    }
  },
  moveToCart: (key) => {
    const it = get().saved.find((i) => lineKey(i) === key);
    if (it) {
      set({ saved: get().saved.filter((i) => lineKey(i) !== key) });
      get().add(it);
    }
  },
  removeSaved: (key) => set({ saved: get().saved.filter((i) => lineKey(i) !== key) }),
  clear: () => {
    set({ items: [] });
    if ((useAuth.getState().customerId)) {
      void clearServerCartApi();
    }
  },
}), { name: "hm-cart", storage, skipHydration: true }));

/* ── Orders placed in this browser ── */
export interface PlacedOrder extends Order {
  shipments: { label: string; date: string; slotLabel: string; productIds: string[] }[];
  address: SavedAddress; gift?: { recipientName: string; message: string; hidePrice: boolean };
  installationSlot?: string; codConfirmation?: boolean; refund?: { amount: number; expected: string; status: string };
  invoiceType?: string | null;
  buyerGstin?: string | null;
}
interface OrdersState {
  orders: PlacedOrder[];
  addOrder: (o: PlacedOrder) => void;
  updateOrder: (id: string, patch: Partial<PlacedOrder>) => void;
  clearOrders: () => void;
}
export const useOrders = create<OrdersState>()(
  persist(
    (set, get) => ({
      orders: [],
      addOrder: (o) => set({ orders: [o, ...get().orders] }),
      updateOrder: (id, patch) =>
        set({ orders: get().orders.map((o) => (o.id === id ? { ...o, ...patch } : o)) }),
      clearOrders: () => set({ orders: [] }),
    }),
    {
      name: "hm-orders",
      version: 2,
      migrate: () => ({ orders: [] }),
      storage,
      skipHydration: true,
    }
  )
);

import { useFit } from "@/lib/api/fit";
import { fetchCurrentCustomer, type CustomerProfile } from "@/lib/api/auth";
import {
  addCartItemApi,
  clearServerCartApi,
  fetchServerCartApi,
  mergeGuestCartApi,
  removeCartItemApi,
  toSkuCode,
  updateCartItemApi,
} from "@/lib/api/cart";
import {
  addWishlistApi,
  fetchAddressesApi,
  fetchWishlistApi,
  removeWishlistApi,
  useCustomerAccountApi,
} from "@/lib/api/customer";
import { fetchMyOrderDetailApi, fetchMyOrdersApi, syncMySupportCasesApi } from "@/lib/api/customerOrders";
import { connectCustomerSse, fetchCustomerNotificationsApi } from "@/lib/api/notifications";
import { setUnauthorizedHandler } from "@/lib/api/http";

let stopCustomerSse: (() => void) | null = null;

function startCustomerLiveSync(customerCode: string): void {
  stopCustomerSse?.();
  const refresh = () => {
    void fetchMyOrdersApi(customerCode).then((r) => {
      if (!r.ok) return;
      // GET /orders returns summaries without lines or address. Keep detail already
      // loaded for an order, and re-fetch it when the order's status has moved on.
      const prevById = new Map(useOrders.getState().orders.map((o) => [o.id, o]));
      const stale: string[] = [];
      const merged = r.data.legacy.map((next) => {
        const prev = prevById.get(next.id);
        if (!prev || prev.lines.length === 0 || next.lines.length > 0) return next;
        if (prev.status !== next.status) stale.push(next.id);
        return {
          ...prev,
          status: next.status,
          timeline: next.timeline.length > 0 ? next.timeline : prev.timeline,
        };
      });
      useOrders.setState({ orders: merged });
      for (const id of stale) {
        void fetchMyOrderDetailApi(id, customerCode).then((d) => {
          if (!d.ok) return;
          useOrders.setState((st) => ({
            orders: st.orders.map((o) => (o.id === d.data.legacy.id ? d.data.legacy : o)),
          }));
        });
      }
    });
    void fetchCustomerNotificationsApi();
  };
  refresh();
  stopCustomerSse = connectCustomerSse((eventName) => {
    refresh();
    if (eventName === "support") void syncMySupportCasesApi();
  });
}

/* ── Mock sign-in (PROJECT.md §11) ── */
interface AuthState {
  customerId: string | null;
  customer: CustomerProfile | null;
  sessionRestored: boolean;
  signIn: (id: string, customer?: CustomerProfile | null) => void;
  setCustomer: (customer: CustomerProfile | null) => void;
  signOut: () => void;
  restoreCustomerSession: () => Promise<void>;
}
export const useAuth = create<AuthState>()(
  persist(
    (set) => ({
      customerId: null,
      customer: null,
      sessionRestored: false,
      signIn: (id, customer = null) => {
        set({ customerId: id, customer, sessionRestored: true });
        {
          const guestItems = useCart.getState().items;
          const pin = useLocation.getState().pincode;
          if (guestItems.length > 0) {
            void mergeGuestCartApi(guestItems, pin).then((r) => {
              if (r.ok) {
                useCart.setState({ items: r.data.items });
                if (r.data.notices && r.data.notices.length > 0) {
                  toast(`Cart updated after sign-in (${r.data.notices.join(" · ")})`);
                }
              }
            });
          } else if (!useSignInModal.getState().pendingAction) {
            void fetchServerCartApi(pin).then((r) => {
              if (r.ok) useCart.setState({ items: r.data });
            });
          }
          void fetchAddressesApi();
          void fetchWishlistApi().then((r) => {
            if (r.ok) useWish.setState({ ids: r.data });
          });
          startCustomerLiveSync(id);
        }
      },
      setCustomer: (customer) =>
        set({
          customer,
          customerId: customer?.customerCode ?? null,
          sessionRestored: true,
        }),
      signOut: () => {
        useFit.getState().reset();
        stopCustomerSse?.();
        stopCustomerSse = null;
        set({ customerId: null, customer: null, sessionRestored: true });
        {
          useOrders.setState({ orders: [] });
          useCustomerAccountApi.setState({ addresses: [], addressesLoaded: false, wishlistLoaded: false });
        }
      },
      restoreCustomerSession: async () => {
        
        const res = await fetchCurrentCustomer();
        if (res.ok && res.data) {
          set({
            customerId: res.data.customerCode,
            customer: res.data,
            sessionRestored: true,
          });
          useMember.setState({ isMember: res.data.isMember });
          const pin = useLocation.getState().pincode;
          void fetchServerCartApi(pin).then((r) => {
            if (r.ok) useCart.setState({ items: r.data });
          });
          void fetchAddressesApi();
          void fetchWishlistApi().then((r) => {
            if (r.ok) useWish.setState({ ids: r.data });
          });
          startCustomerLiveSync(res.data.customerCode);
        } else {
          set({ customerId: null, customer: null, sessionRestored: true });
        }
      },
    }),
    { name: "hm-auth", storage, skipHydration: true }
  )
);

if ((typeof window !== "undefined")) {
  setUnauthorizedHandler(() => {
    useAuth.getState().signOut();
  });
}

/* ── Wishlist ── */
interface WishState { ids: string[]; toggle: (id: string) => void }
export const useWish = create<WishState>()(persist((set, get) => ({
  ids: [],
  toggle: (id) => {
    const exists = get().ids.includes(id);
    set({ ids: exists ? get().ids.filter((x) => x !== id) : [...get().ids, id] });
    if ((useAuth.getState().customerId)) {
      void (exists ? removeWishlistApi(id) : addWishlistApi(id));
    }
  },
}), { name: "hm-wish", storage, skipHydration: true }));

export const rehydrateAll = async () => {
  {
    await Promise.all([useLocation, useMember, useCart, useWish].map((s) => s.persist.rehydrate()));
    await useAuth.getState().restoreCustomerSession();
    return;
  }
};
