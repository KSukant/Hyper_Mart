import fs from "node:fs";
import path from "node:path";
import { getPrice } from "../src/lib/pricing";
import { getCartCharges } from "../src/lib/delivery";
import { products, productById, pincodes, offers } from "../src/mocks";
import type { CartItem } from "../src/types";

const MASTER_PATH = path.resolve("seed/master-data.json");
const OUT_PATH = path.resolve("backend/tests/fixtures/pricing_parity.json");

const FIXED_ISO = "2026-12-15T18:00:00Z";
const FIXED_NOW_MS = Date.parse(FIXED_ISO);
const CITY_ID = "cbe";

function main() {
  const master = JSON.parse(fs.readFileSync(MASTER_PATH, "utf-8"));
  // Align dynamic Date.now() mock offers with the persisted master-data.json offer windows
  const masterOffersById = new Map<string, { startsAt: string; endsAt: string }>(
    (master.catalogue.offers as Array<{ id: string; startsAt: string; endsAt: string }>).map(
      (o) => [o.id, o]
    )
  );
  for (const o of offers) {
    const m = masterOffersById.get(o.id);
    if (m) {
      o.startsAt = m.startsAt;
      o.endsAt = m.endsAt;
    }
  }
  const masterSkus: Array<{
    skuCode?: string;
    id?: string;
    productId: string;
    variantKey: string;
    soldByWeight: boolean;
  }> = master.catalogue.skus;

  // 1. All 126 SKUs (regular + member at FIXED_ISO)
  const skuCases = masterSkus.map((s) => {
    const code = s.skuCode ?? s.id!;
    const prod = productById(s.productId);
    if (!prod) throw new Error(`Missing product ${s.productId}`);
    const reg = getPrice(prod, CITY_ID, false, FIXED_NOW_MS);
    const mem = getPrice(prod, CITY_ID, true, FIXED_NOW_MS);
    return {
      skuCode: code,
      productCode: s.productId,
      cityCode: CITY_ID,
      regular: {
        mrpPaise: reg.mrp * 100,
        pricePaise: reg.price * 100,
        finalPricePaise: reg.finalPrice * 100,
        memberPricePaise: reg.memberPrice !== undefined ? reg.memberPrice * 100 : null,
        discountPct: reg.discountPct,
        offerCode: reg.offer?.id ?? null,
      },
      member: {
        mrpPaise: mem.mrp * 100,
        pricePaise: mem.price * 100,
        finalPricePaise: mem.finalPrice * 100,
        memberPricePaise: mem.memberPrice !== undefined ? mem.memberPrice * 100 : null,
        discountPct: mem.discountPct,
        offerCode: mem.offer?.id ?? null,
      },
    };
  });

  // Helper to find first SKU for a product
  const skuFor = (prodId: string) => {
    const found = masterSkus.find((s) => s.productId === prodId);
    if (!found) throw new Error(`No SKU for ${prodId}`);
    return found.skuCode ?? found.id!;
  };

  const foodProds = products.filter((p) => p.department === "food");
  const fashionProds = products.filter((p) => p.department === "fashion");
  const beautyProds = products.filter((p) => p.department === "beauty");
  const elecProds = products.filter((p) => p.department === "electronics");
  const chilledProd = products.find(
    (p) => p.handling.includes("chilled") || p.handling.includes("frozen")
  );
  const heavyProd = products.find((p) => p.handling.includes("heavy"));
  const instProd = products.find(
    (p) => p.attrs.department === "electronics" && Boolean(p.attrs.installation?.fee)
  );

  const serviceablePin = pincodes.find((p) => p.serviceable)!;
  const bandBPin = pincodes.find((p) => p.serviceable && p.distanceBand === "B") ?? serviceablePin;

  // 2. 22 realistic carts
  const rawCartDefs: Array<{
    name: string;
    pincode: string;
    isMember: boolean;
    cod: boolean;
    giftWrap: boolean;
    installation: boolean;
    atIso: string;
    lines: Array<{ productId: string; qty: number }>;
  }> = [
    {
      name: "single_food_below_free_delivery",
      pincode: serviceablePin.pincode,
      isMember: false,
      cod: false,
      giftWrap: false,
      installation: false,
      atIso: FIXED_ISO,
      lines: [{ productId: foodProds[0].id, qty: 2 }],
    },
    {
      name: "single_food_member_giftwrap",
      pincode: serviceablePin.pincode,
      isMember: true,
      cod: false,
      giftWrap: true,
      installation: false,
      atIso: FIXED_ISO,
      lines: [{ productId: foodProds[1].id, qty: 3 }],
    },
    {
      name: "food_cod_band_b",
      pincode: bandBPin.pincode,
      isMember: false,
      cod: true,
      giftWrap: false,
      installation: false,
      atIso: FIXED_ISO,
      lines: [{ productId: foodProds[2].id, qty: 1 }],
    },
    {
      name: "fashion_prepaid_giftwrap_non_member",
      pincode: serviceablePin.pincode,
      isMember: false,
      cod: false,
      giftWrap: true,
      installation: false,
      atIso: FIXED_ISO,
      lines: [{ productId: fashionProds[0].id, qty: 1 }],
    },
    {
      name: "fashion_member_multi",
      pincode: serviceablePin.pincode,
      isMember: true,
      cod: false,
      giftWrap: false,
      installation: false,
      atIso: FIXED_ISO,
      lines: [
        { productId: fashionProds[0].id, qty: 2 },
        { productId: fashionProds[1].id, qty: 1 },
      ],
    },
    {
      name: "beauty_prepaid",
      pincode: serviceablePin.pincode,
      isMember: false,
      cod: false,
      giftWrap: false,
      installation: false,
      atIso: FIXED_ISO,
      lines: [
        { productId: beautyProds[0].id, qty: 1 },
        { productId: beautyProds[1].id, qty: 2 },
      ],
    },
    {
      name: "electronics_with_installation",
      pincode: serviceablePin.pincode,
      isMember: false,
      cod: false,
      giftWrap: false,
      installation: true,
      atIso: FIXED_ISO,
      lines: [{ productId: (instProd ?? elecProds[0]).id, qty: 1 }],
    },
    {
      name: "mixed_4_domains_member",
      pincode: serviceablePin.pincode,
      isMember: true,
      cod: false,
      giftWrap: true,
      installation: false,
      atIso: FIXED_ISO,
      lines: [
        { productId: foodProds[0].id, qty: 2 },
        { productId: fashionProds[0].id, qty: 1 },
        { productId: beautyProds[0].id, qty: 1 },
        { productId: elecProds[0].id, qty: 1 },
      ],
    },
    {
      name: "outside_offer_window_future",
      pincode: serviceablePin.pincode,
      isMember: false,
      cod: false,
      giftWrap: false,
      installation: false,
      atIso: "2030-01-01T00:00:00Z",
      lines: [
        { productId: foodProds[0].id, qty: 1 },
        { productId: elecProds[0].id, qty: 1 },
      ],
    },
  ];

  if (chilledProd) {
    rawCartDefs.push({
      name: "chilled_cold_chain",
      pincode: serviceablePin.pincode,
      isMember: false,
      cod: false,
      giftWrap: false,
      installation: false,
      atIso: FIXED_ISO,
      lines: [{ productId: chilledProd.id, qty: 2 }],
    });
  }
  if (heavyProd) {
    rawCartDefs.push({
      name: "heavy_item_fee",
      pincode: serviceablePin.pincode,
      isMember: false,
      cod: false,
      giftWrap: false,
      installation: false,
      atIso: FIXED_ISO,
      lines: [{ productId: heavyProd.id, qty: 1 }],
    });
  }

  // Add additional single/pair carts up to 22 total
  for (let i = 0; rawCartDefs.length < 22 && i < products.length; i += 1) {
    const p = products[i];
    rawCartDefs.push({
      name: `cart_prod_${p.id}`,
      pincode: i % 2 === 0 ? serviceablePin.pincode : bandBPin.pincode,
      isMember: i % 3 === 0,
      cod: i % 4 === 0 && p.codAllowed,
      giftWrap: i % 5 === 0,
      installation: false,
      atIso: FIXED_ISO,
      lines: [{ productId: p.id, qty: (i % 3) + 1 }],
    });
  }

  const cartCases = rawCartDefs.map((c) => {
    const area = pincodes.find((p) => p.pincode === c.pincode)!;
    const nowMs = Date.parse(c.atIso);
    const cartItems: CartItem[] = c.lines.map((ln) => ({
      productId: ln.productId,
      variantKey: "default",
      qty: ln.qty,
    }));
    const charges = getCartCharges(cartItems, area, area.cityId ?? "cbe", c.isMember, nowMs, {
      cod: c.cod,
      giftWrap: c.giftWrap,
      installation: c.installation,
    });
    return {
      name: c.name,
      pincode: c.pincode,
      isMember: c.isMember,
      cod: c.cod,
      giftWrap: c.giftWrap,
      installation: c.installation,
      atIso: c.atIso,
      lines: c.lines.map((ln) => ({ skuCode: skuFor(ln.productId), qty: ln.qty })),
      expected: {
        itemsTotalPaise: charges.itemsTotal * 100,
        mrpTotalPaise: charges.mrpTotal * 100,
        discountPaise: charges.discount * 100,
        memberSavingPaise: charges.memberSaving * 100,
        deliveryFeePaise: charges.delivery * 100,
        coldChainFeePaise: charges.coldChain * 100,
        heavyFeePaise: charges.heavy * 100,
        codFeePaise: charges.cod * 100,
        giftWrapFeePaise: charges.giftWrap * 100,
        installationFeePaise: charges.installation * 100,
        taxInclusivePaise: charges.taxInclusive * 100,
        totalPaise: charges.total * 100,
      },
    };
  });

  // 3. All 24 pincodes
  const masterPinByCode = new Map<string, { codEligible?: boolean }>(
    (master.locations.pincodes as Array<{ pincode: string; codEligible?: boolean }>).map((p) => [
      p.pincode,
      p,
    ])
  );
  const masterWhByCode = new Map<string, { active?: boolean }>(
    (master.locations.warehouses as Array<{ id: string; active?: boolean }>).map((w) => [w.id, w])
  );
  const pincodeCases = pincodes.map((p) => {
    const whActive = p.warehouseId ? Boolean(masterWhByCode.get(p.warehouseId)?.active) : false;
    return {
      pincode: p.pincode,
      serviceable: Boolean(p.serviceable && whActive),
      warehouseCode: p.warehouseId,
      cityCode: p.cityId,
      codEligible: Boolean(
        p.serviceable && whActive && (masterPinByCode.get(p.pincode)?.codEligible ?? p.serviceable)
      ),
    };
  });

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(
    OUT_PATH,
    JSON.stringify(
      {
        fixedIso: FIXED_ISO,
        skuCount: skuCases.length,
        cartCount: cartCases.length,
        pincodeCount: pincodeCases.length,
        skus: skuCases,
        carts: cartCases,
        pincodes: pincodeCases,
      },
      null,
      2
    )
  );
  console.log(
    `Exported pricing_parity.json: ${skuCases.length} SKUs, ${cartCases.length} carts, ${pincodeCases.length} pincodes`
  );
}

main();
