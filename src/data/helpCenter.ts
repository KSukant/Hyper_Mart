import type { HelpFacts } from "@/lib/api/help";
import { paiseToRupees } from "@/lib/api/mappers";
import { formatINR } from "@/lib/format";

export type HelpTopicId =
  | "orders-delivery"
  | "payments-cod"
  | "returns-refunds"
  | "cancellations"
  | "account-signin"
  | "delivery-code-safety"
  | "pincodes-service-area"
  | "offers-membership";

export interface HelpArticle {
  id: string;
  question: string;
  answer: string;
  steps?: string[];
  links?: Array<{ label: string; to: string }>;
}

export interface HelpTopic {
  id: HelpTopicId;
  title: string;
  summary: string;
  iconName:
    | "truck"
    | "wallet"
    | "rotate"
    | "ban"
    | "user"
    | "shield"
    | "map"
    | "sparkles";
  articles: (facts: HelpFacts) => HelpArticle[];
}

export const HELP_TOPIC_ALIASES: Record<string, HelpTopicId> = {
  delivery: "orders-delivery",
  returns: "returns-refunds",
  invoice: "payments-cod",
  contact: "orders-delivery",
};

export const HELP_TOPICS: HelpTopic[] = [
  {
    id: "orders-delivery",
    title: "Orders & delivery",
    summary: "Track orders, delivery slots, cold-chain fees & free delivery thresholds.",
    iconName: "truck",
    articles: (f) => {
      const free = formatINR(paiseToRupees(f.deliveryRules.freeDeliveryThresholdPaise));
      const memberFree = formatINR(paiseToRupees(f.deliveryRules.memberFreeDeliveryThresholdPaise));
      const minOrder = formatINR(paiseToRupees(f.deliveryRules.smallOrderMinimumPaise));
      const cold = formatINR(paiseToRupees(f.deliveryRules.coldChainFeePaise));
      const heavy = formatINR(paiseToRupees(f.deliveryRules.heavyItemFeePaise));
      const bandA = formatINR(paiseToRupees(f.deliveryRules.baseFeeByBandPaise.A ?? 2900));
      const bandB = formatINR(paiseToRupees(f.deliveryRules.baseFeeByBandPaise.B ?? 3900));
      const bandC = formatINR(paiseToRupees(f.deliveryRules.baseFeeByBandPaise.C ?? 5900));
      return [
        {
          id: "delivery-fees",
          question: "How are delivery fees and free-delivery thresholds calculated?",
          answer: `Delivery is free on orders above ${free} (${memberFree} for Rewards members). Below that threshold, standard slot delivery starts at ${bandA} (Band A), ${bandB} (Band B), or ${bandC} (Band C) based on your pincode distance. Minimum order value is ${minOrder}. Chilled/frozen items add a ${cold} cold-chain fee, and heavy appliances add ${heavy}.`,
          steps: [
            "Check your delivery pincode in the top header before adding items.",
            "Choose a date and time slot during Checkout Step 2.",
            "Watch the free-delivery progress bar in your Cart or Mini-Cart.",
          ],
          links: [
            { label: "My orders", to: "/orders" },
            { label: "View cart", to: "/cart" },
          ],
        },
        {
          id: "track-order",
          question: "How do I track my active order?",
          answer:
            "Every order moves through live warehouse and delivery stages: Confirmed -> Released -> Picking -> Packing -> QC Passed -> Out for delivery -> Delivered.",
          steps: [
            "Open My Orders from the top navigation or Account menu.",
            "Select an order to see its live timeline, packages, and delivery slot.",
          ],
          links: [{ label: "Track my orders", to: "/orders" }],
        },
        {
          id: "out-of-stock",
          question: "What happens if an item is out of stock during picking?",
          answer:
            "For groceries, our picker checks availability in real time. Any shortage or variable-weight difference is automatically credited or queued for refund according to your order's final payable amount.",
          links: [{ label: "Raise a complaint", to: "/help/complaint" }],
        },
      ];
    },
  },
  {
    id: "payments-cod",
    title: "Payments & COD",
    summary: "UPI/cards, 15-minute payment window, Cash on Delivery & GST invoices.",
    iconName: "wallet",
    articles: (f) => {
      const codFee = formatINR(paiseToRupees(f.codRules.feePaise));
      const codLimit =
        f.codRules.maxOrderValuePaise != null
          ? ` up to ${formatINR(paiseToRupees(f.codRules.maxOrderValuePaise))}`
          : "";
      return [
        {
          id: "payment-window",
          question: `What is the ${f.paymentWindowMinutes}-minute online payment window?`,
          answer: `When you choose online payment (UPI, Card, NetBanking, or Wallet), HyperMart reserves your stock for ${f.paymentWindowMinutes} minutes while waiting for bank confirmation. If payment fails, you can retry within that window. If it expires unpaid, the order is automatically cancelled and reserved stock is released.`,
          links: [{ label: "My orders", to: "/orders" }],
        },
        {
          id: "cod-rules",
          question: "When is Cash on Delivery (COD) available?",
          answer: f.codRules.enabled
            ? `Cash on Delivery is available${codLimit} in COD-eligible Coimbatore pincodes with a ${codFee} COD handling fee. You can pay cash or UPI to the delivery partner at your doorstep.`
            : "Cash on Delivery is currently disabled.",
          links: [{ label: "Check serviceable pincodes", to: "/help/pincodes-service-area" }],
        },
        {
          id: "gst-invoice",
          question: "Where can I view or download my GST invoice?",
          answer:
            "GST tax invoices (INV-...) are generated automatically once your order passes Quality Check (QC) in the warehouse. Open any order detail page to view itemized CGST/SGST and download or print the invoice.",
          links: [{ label: "Open My Orders", to: "/orders" }],
        },
      ];
    },
  },
  {
    id: "returns-refunds",
    title: "Returns & refunds",
    summary: "Department return windows, pickup inspection & refund timelines.",
    iconName: "rotate",
    articles: (f) => [
      {
        id: "return-windows",
        question: "What are the return windows by product category?",
        answer: `Return eligibility depends on the department: Fresh produce (complaint only — no standard pickup return), Packed food (${f.returnWindowsDays.food_packed} day), Beauty (${f.returnWindowsDays.beauty} days unopened), Fashion (${f.returnWindowsDays.fashion} days unused with tags), and Electronics (${f.returnWindowsDays.electronics} days with matching serial number).`,
        steps: [
          "Open the delivered order from My Orders.",
          "Click Request Return on eligible items within the return window.",
          "For fresh produce quality issues, raise a quality complaint instead.",
        ],
        links: [
          { label: "Start a return from My Orders", to: "/orders" },
          { label: "Raise a complaint", to: "/help/complaint" },
        ],
      },
      {
        id: "refund-method",
        question: "How and when are refunds credited?",
        answer:
          "Online-paid orders are refunded back to your original payment method after Finance approval. COD refunds are processed to your verified bank account or UPI ID.",
        links: [{ label: "Track order & refunds", to: "/orders" }],
      },
    ],
  },
  {
    id: "cancellations",
    title: "Cancellations",
    summary: "When you can cancel an order and how refunds are handled.",
    iconName: "ban",
    articles: () => [
      {
        id: "cancel-before-release",
        question: "Until what stage can I cancel my order?",
        answer:
          "You can cancel directly from the Order Detail page before the order is released to the warehouse for picking (Placed or Confirmed status). Once warehouse picking starts, cancellation is locked and you can request a return after delivery or contact Support.",
        steps: [
          "Go to My Orders and open the order.",
          "Click Cancel Order if the status is still Placed or Confirmed.",
          "Prepaid orders cancelled before release receive an automatic refund.",
        ],
        links: [
          { label: "My orders", to: "/orders" },
          { label: "Raise a complaint", to: "/help/complaint" },
        ],
      },
    ],
  },
  {
    id: "account-signin",
    title: "Account & sign-in",
    summary: "Mobile OTP sign-in, saved addresses, profile & notifications.",
    iconName: "user",
    articles: () => [
      {
        id: "otp-signin",
        question: "How does sign-in work?",
        answer:
          "Customer accounts use your 10-digit Indian mobile number and a 6-digit OTP. When you add items as a guest and sign in, your guest cart merges into your account automatically.",
        links: [
          { label: "My profile", to: "/account" },
          { label: "Saved addresses", to: "/account/addresses" },
        ],
      },
      {
        id: "notifications-help",
        question: "Where do order updates and support replies appear?",
        answer:
          "All order updates, delivery codes, refund releases, and Support replies appear live in your in-app Notification Centre and on the My Complaints page.",
        links: [
          { label: "Notifications", to: "/account/notifications" },
          { label: "My complaints", to: "/help/complaints" },
        ],
      },
    ],
  },
  {
    id: "delivery-code-safety",
    title: "Delivery code & safety",
    summary: "4-digit delivery verification code & doorstep handover rules.",
    iconName: "shield",
    articles: (f) => [
      {
        id: "delivery-code",
        question: `What is the ${f.deliveryCodeDigits}-digit delivery code and who should I share it with?`,
        answer: `Every order gets a unique ${f.deliveryCodeDigits}-digit delivery verification code once it is packed and ready for dispatch. Share this code ONLY with the HyperMart delivery partner at your doorstep to confirm handover.`,
        steps: [
          "Find your 4-digit code on the Order Confirmation or Order Detail page.",
          "Verify your sealed packages before sharing the code with the rider.",
        ],
        links: [{ label: "View my orders", to: "/orders" }],
      },
    ],
  },
  {
    id: "pincodes-service-area",
    title: "Pincodes & service area",
    summary: "Coimbatore launch coverage, serviceable pincodes & COD zones.",
    iconName: "map",
    articles: (f) => {
      const codCount = f.serviceablePincodes.filter((p) => p.codEligible).length;
      const samplePins = f.serviceablePincodes
        .slice(0, 6)
        .map((p) => `${p.pincode} (${p.area})`)
        .join(", ");
      return [
        {
          id: "coimbatore-coverage",
          question: "Which cities and pincodes does HyperMart currently serve?",
          answer: `HyperMart currently delivers in ${f.launchCities.join(", ")} across ${f.serviceablePincodes.length} serviceable pincodes (${codCount} COD-eligible). Sample areas: ${samplePins}${f.serviceablePincodes.length > 6 ? ", and more." : "."}`,
          steps: [
            "Click the Deliver To pincode selector in the top header.",
            "Enter your 6-digit pincode to confirm delivery slots and COD availability.",
          ],
          links: [{ label: "Browse products", to: "/shop" }],
        },
      ];
    },
  },
  {
    id: "offers-membership",
    title: "Offers & membership",
    summary: "Rewards member pricing, free delivery perks & active deals.",
    iconName: "sparkles",
    articles: (f) => {
      const memberFree = formatINR(paiseToRupees(f.deliveryRules.memberFreeDeliveryThresholdPaise));
      const regularFree = formatINR(paiseToRupees(f.deliveryRules.freeDeliveryThresholdPaise));
      return [
        {
          id: "member-perks",
          question: "What benefits do Rewards members get?",
          answer: `Rewards members unlock a lower free-delivery threshold of ${memberFree} (vs ${regularFree} for standard orders) plus exclusive member pricing on eligible catalogue items.`,
          links: [
            { label: "Member savings", to: "/account/savings" },
            { label: "Today's deals", to: "/deals" },
          ],
        },
      ];
    },
  },
];

export function resolveHelpTopic(slug: string): HelpTopic | undefined {
  const mapped = HELP_TOPIC_ALIASES[slug] ?? slug;
  return HELP_TOPICS.find((t) => t.id === mapped);
}
