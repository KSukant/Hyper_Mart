import { useState, useEffect, useCallback } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";

/**
 * Shared optimistic query-param controller for domain storefronts.
 * Updates UI filter state synchronously in 0ms while keeping URLSearchParams synced in the background.
 */
export function useDomainParams() {
  const navigate = useNavigate();
  const path = useLocation().pathname;
  const [sp] = useSearchParams();
  const [overrides, setOverrides] = useState<Record<string, string | null>>({});

  useEffect(() => {
    setOverrides({});
  }, [sp]);

  const getParam = useCallback(
    (k: string): string | null => {
      if (k in overrides) return overrides[k] ?? null;
      return sp.get(k);
    },
    [overrides, sp]
  );

  const setParam = useCallback(
    (k: string, v: string | null) => {
      const next = new URLSearchParams(sp.toString());
      Object.entries(overrides).forEach(([ok, ov]) => {
        if (ov) next.set(ok, ov);
        else next.delete(ok);
      });

      if (k === "c" || k === "type") {
        setOverrides((prev) => ({ ...prev, c: v, type: null }));
        next.delete("type");
        if (v) next.set("c", v);
        else next.delete("c");
      } else {
        setOverrides((prev) => ({ ...prev, [k]: v }));
        if (v) next.set(k, v);
        else next.delete(k);
      }

      const qs = next.toString();
      navigate(`${path}${qs ? `?${qs}` : ""}`, { replace: true, preventScrollReset: true });
    },
    [overrides, path, navigate, sp]
  );

  const applyFilterMap = useCallback(
    (keys: string[], values: Record<string, string>) => {
      const patch: Record<string, string | null> = {};
      const next = new URLSearchParams(sp.toString());
      keys.forEach((k) => {
        const val = values[k] || null;
        patch[k] = val;
        if (val) next.set(k, val);
        else next.delete(k);
      });
      setOverrides((prev) => ({ ...prev, ...patch }));
      const qs = next.toString();
      navigate(`${path}${qs ? `?${qs}` : ""}`, { replace: true, preventScrollReset: true });
    },
    [path, navigate, sp]
  );

  const clearAllParams = useCallback(() => {
    const cleared: Record<string, string | null> = {};
    sp.forEach((_v, k) => {
      cleared[k] = null;
    });
    Object.keys(overrides).forEach((k) => {
      cleared[k] = null;
    });
    setOverrides(cleared);
    navigate(path, { replace: true, preventScrollReset: true });
  }, [overrides, path, navigate, sp]);

  return { sp, path, getParam, setParam, applyFilterMap, clearAllParams };
}

