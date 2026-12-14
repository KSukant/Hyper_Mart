// Content for the help and legal pages. Numbers come from the business rules in
// src/mocks/rules.ts and src/mocks/catalog.ts, so a rule change updates every page.
// Contact details are demo placeholders until the business supplies real ones.
import { codRules, deliveryRules, gstin, orderChangeRules, returnPolicies } from "@/mocks";
import { formatINR } from "@/lib/format";

export interface InfoSection {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
}

export interface InfoPage {
  title: string;
  intro: string;
  sections: InfoSection[];
  related?: { label: string; href: string }[];
}

const lead = deliveryRules.leadDaysByDepartment;

export const HELP_PAGES: Record<string, InfoPage> = {
  delivery: {
    title: "Delivery help",
    intro: "We deliver from our own city warehouses with our own delivery team.",
    sections: [
      {
        heading: "Delivery charges",
        bullets: [
          `Free delivery on orders above ${formatINR(deliveryRules.freeDeliveryThreshold)}, or above ${formatINR(deliveryRules.memberFreeDeliveryThreshold)} for Rewards members.`,
          `Below that, delivery costs ${formatINR(deliveryRules.baseFeeByBand.A)}–${formatINR(deliveryRules.baseFeeByBand.C)} depending on your pincode.`,
          `Chilled and frozen items add a ${formatINR(deliveryRules.coldChainFee)} cold-chain fee per order.`,
          `Heavy items (such as 5 L oil or 10 kg atta) add ${formatINR(deliveryRules.heavyItemFee)} per item. Large appliances get free two-person delivery.`,
          `The smallest order we deliver is ${formatINR(deliveryRules.smallOrderMinimum)}.`,
        ],
      },
      {
        heading: "When it arrives",
        bullets: [
          `Food: ${lead.food === 0 ? "same day" : `${lead.food} day(s)`} when you order before the warehouse cut-off, otherwise next day.`,
          `Beauty: ${lead.beauty} day. Fashion and electronics: ${lead.fashion} days. Large appliances: 3 days.`,
          "Orders with items from several departments arrive in separate shipments, each with its own date.",
          "On Sundays we deliver food and beauty; fashion and electronics move to Monday.",
        ],
      },
      {
        heading: "Changing an order",
        paragraphs: [
          "You can change or cancel an order until it is packed. Open My orders and choose the order.",
          `If an item runs out we ask you first. With no reply in ${orderChangeRules.substitutionReplyMinutes} minutes, the item is removed and refunded.`,
        ],
      },
    ],
    related: [{ label: "Track my orders", href: "/orders" }, { label: "Return policy", href: "/legal/returns" }],
  },
  invoice: {
    title: "Invoices",
    intro: "Every order comes with a GST invoice.",
    sections: [
      {
        heading: "Getting your invoice",
        bullets: [
          "Open My orders, choose the order and download the invoice once it is delivered.",
          "Each shipment has its own invoice when an order arrives in parts.",
          `Our GSTIN appears on every invoice (${gstin}).`,
        ],
      },
      {
        heading: "Business invoices",
        paragraphs: ["For a GST invoice in your company's name, place the order through Bulk & business orders."],
      },
    ],
    related: [{ label: "My orders", href: "/orders" }, { label: "Bulk & business orders", href: "/bulk" }],
  },
  contact: {
    title: "Contact support",
    intro: "Most questions are answered fastest from the order itself: open My orders and choose Get help.",
    sections: [
      {
        heading: "Reach us",
        bullets: [
          "Phone: 1800-000-0000 (demo number), 8 am to 10 pm every day.",
          "Email: support@hypermart.example (demo address). We reply within 24 hours.",
          "WhatsApp updates are sent to the number on your account if you turned them on.",
        ],
      },
      {
        heading: "Before you contact us",
        bullets: [
          "Keep your order number ready (it starts with HM).",
          "For damaged or wrong items, take a photo. Beauty and electronics claims also need an unboxing video.",
        ],
      },
    ],
    related: [{ label: "Return policy", href: "/legal/returns" }, { label: "Grievance officer", href: "/legal/grievance" }],
  },
};

export const LEGAL_PAGES: Record<string, InfoPage> = {
  returns: {
    title: "Return policy",
    intro: "Each product page shows its return rule, and the rule is saved on your order when you buy.",
    sections: [
      ...returnPolicies.map((p) => ({ heading: p.label, bullets: p.conditions })),
      {
        heading: "How to start a return",
        bullets: [
          "Open My orders, choose the order and select Return or Report a problem.",
          "Add the photo or video the rule asks for. Our warehouse inspects returned items.",
          "Refunds go back to your original payment method (fresh and perishable items can also go to store credit). Replacements ship as a new delivery.",
        ],
      },
    ],
    related: [{ label: "My orders", href: "/orders" }, { label: "Contact support", href: "/help/contact" }],
  },
  terms: {
    title: "Terms of use",
    intro: "These terms apply when you shop on HyperMart.",
    sections: [
      { heading: "Prices and stock", paragraphs: ["Prices, offers and stock depend on your delivery pincode and can change until you place the order. The price you pay is the one shown at checkout."] },
      {
        heading: "Payments",
        bullets: [
          "We accept UPI, cards, net banking, wallets and cash on delivery.",
          `Cash on delivery is available for orders up to ${formatINR(codRules.maxOrderValue)} with a ${formatINR(codRules.fee)} fee. Orders above ${formatINR(codRules.confirmationAbove)} are confirmed first.`,
          `After ${codRules.maxRefusalsBeforePrepaidOnly} refused cash-on-delivery orders, the account can only pay online.`,
        ],
      },
      { heading: "Your account", paragraphs: ["Keep your sign-in codes private. You are responsible for orders placed from your account."] },
      { heading: "Returns", paragraphs: ["Returns follow the return policy shown on each product page and saved on your order."] },
    ],
    related: [{ label: "Privacy policy", href: "/legal/privacy" }, { label: "Return policy", href: "/legal/returns" }],
  },
  privacy: {
    title: "Privacy policy",
    intro: "We collect only what we need to deliver your orders.",
    sections: [
      { heading: "What we collect", bullets: ["Name, mobile number and email.", "Delivery addresses and building access notes.", "Orders, returns and payment status (never full card numbers).", "Optional profiles you save: sizes, beauty profile and devices."] },
      { heading: "How we use it", bullets: ["To deliver, support and refund your orders.", "To show prices and stock for your pincode.", "To send offers or restock alerts only if you turned them on."] },
      { heading: "Your choices", paragraphs: ["You can change notification settings in My account at any time, or ask support to delete your account."] },
    ],
    related: [{ label: "My account", href: "/account" }, { label: "Terms of use", href: "/legal/terms" }],
  },
  grievance: {
    title: "Grievance officer",
    intro: "If support hasn't solved your problem, you can write to our grievance officer.",
    sections: [
      { heading: "Contact", bullets: ["Grievance Officer, HyperMart (demo details)", "Email: grievance@hypermart.example", "We acknowledge within 48 hours and resolve within 30 days."] },
      { heading: "Include", bullets: ["Your order number", "What happened and what you've already tried", "Photos or videos if relevant"] },
    ],
    related: [{ label: "Contact support", href: "/help/contact" }],
  },
};
