import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { TaskPage } from "@/components/layout/TaskPage";
import { LinkButton } from "@/components/ui/primitives";
import { useAuth, useCart } from "@/store";
import { createCheckoutSessionApi } from "@/lib/api/checkoutV2";
import { toSkuCode } from "@/lib/api/cart";

export default function CheckoutEntryRedirect() {
  const navigate = useNavigate();
  const customerId = useAuth((s) => s.customerId);
  const sessionRestored = useAuth((s) => s.sessionRestored);
  const cartItems = useCart((s) => s.items);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionRestored) return;
    if (cartItems.length === 0) {
      navigate("/cart", { replace: true });
      return;
    }
    if (!customerId) {
      navigate("/checkout/new", { replace: true });
      return;
    }
    let alive = true;
    const mappedItems = cartItems.map((ci) => ({
      skuCode: toSkuCode(ci),
      qty: ci.qty,
      weightGrams: ci.weightGrams,
    }));
    void createCheckoutSessionApi({
      source: "cart",
      items: mappedItems,
    }).then((res) => {
      if (!alive) return;
      if (res.ok) {
        navigate(`/checkout/${res.data.sessionCode}`, { replace: true });
      } else {
        setErr(res.error.message);
      }
    });
    return () => {
      alive = false;
    };
  }, [sessionRestored, customerId, cartItems, navigate]);

  return (
    <TaskPage crumbs={[{ label: "Home", href: "/" }, { label: "Checkout" }]}>
      <div className="mx-auto max-w-md py-20 text-center">
        {err ? (
          <div className="space-y-4">
            <p className="text-sm font-medium text-rose-700">{err}</p>
            <LinkButton href="/cart" variant="primary">
              Back to cart
            </LinkButton>
          </div>
        ) : (
          <p className="text-sm text-muted">Preparing your checkout…</p>
        )}
      </div>
    </TaskPage>
  );
}
