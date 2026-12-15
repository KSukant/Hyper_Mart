// Master customer profiles (addresses and preferences only — no fake order history).
import type { Customer, Review } from "@/types";

const now = new Date();
const daysAgo = (n: number, h = 10) => {
  const d = new Date(now);
  d.setDate(d.getDate() - n);
  d.setHours(h, 0, 0, 0);
  return d.toISOString();
};

export const demoCustomers: Customer[] = [
  {
    id: "cu-001",
    name: "Priya Raman",
    phone: "+91 98400 00001",
    email: "priya.demo@example.com",
    language: "en",
    isMember: true,
    memberSince: "2026-03-14",
    defaultAddressId: "ad-001",
    addresses: [
      {
        id: "ad-001",
        label: "Home",
        name: "Priya Raman",
        phone: "+91 98400 00001",
        line1: "Flat 804, Tower B, Green Meadows",
        line2: "Avinashi Road",
        landmark: "Opposite Fun Mall",
        area: "Peelamedu",
        city: "Coimbatore",
        state: "Tamil Nadu",
        pincode: "641004",
        access: {
          buildingType: "gated_community",
          floor: 8,
          lift: true,
          gateNote: "Enter through Gate 2; security will call the flat",
        },
      },
      {
        id: "ad-002",
        label: "Work",
        name: "Priya Raman",
        phone: "+91 98400 00001",
        line1: "3rd Floor, Tidel Park",
        area: "Peelamedu",
        city: "Coimbatore",
        state: "Tamil Nadu",
        pincode: "641004",
        access: {
          buildingType: "office",
          floor: 3,
          lift: true,
          gateNote: "Leave at reception desk",
        },
      },
    ],
    fitProfile: { heightCm: 162, usualTopSize: "M", usualWaist: 30, preferredFit: "Regular" },
    beautyProfile: { skinType: "combination", hairType: "wavy", preferredShades: ["Natural Beige 220", "Rosy Sunday MP2"] },
    savedDevices: [{ model: "iPhone 12", addedOn: "2026-05-02" }],
    consents: { orderUpdates: true, offers: true, restock: true, whatsapp: true },
    codRefusals: 0,
  },
  {
    id: "cu-002",
    name: "Arjun Menon",
    phone: "+91 98950 00002",
    email: "arjun.demo@example.com",
    language: "ml",
    isMember: false,
    defaultAddressId: "ad-003",
    addresses: [
      {
        id: "ad-003",
        label: "Home",
        name: "Arjun Menon",
        phone: "+91 98950 00002",
        line1: "House 21, Chakkaraparambu Road",
        landmark: "Near Edappally Church",
        area: "Edappally",
        city: "Kochi",
        state: "Kerala",
        pincode: "682024",
        access: {
          buildingType: "independent_house",
          doorstepHandover: true,
          accessibilityNote: "Elderly parent at home — please hand over at the door",
        },
      },
    ],
    consents: { orderUpdates: true, offers: false, restock: true, whatsapp: true },
    codRefusals: 1,
  },
];

export const reviews: Review[] = [
  { id: "rv-1", productId: "p-food-001", customerName: "Lakshmi S.", rating: 5, title: "Exactly the ripeness I picked", body: "Chose 'raw' and they lasted the whole week.", date: daysAgo(3), verifiedPurchase: true, tags: ["Fresh", "Grade as described"] },
  { id: "rv-2", productId: "p-food-001", customerName: "Karthik R.", rating: 3, title: "Two were soft", body: "Reported two soft tomatoes with a photo and got ₹8 back the same day.", date: daysAgo(10), verifiedPurchase: true, tags: ["Partial refund"] },
  { id: "rv-3", productId: "p-fash-001", customerName: "Vignesh P.", rating: 4, title: "Good fabric, slightly long", body: "Soft cotton. Runs a little long for my height (170 cm).", date: daysAgo(6), verifiedPurchase: true, tags: ["True to size", "Fabric: soft"] },
  { id: "rv-4", productId: "p-fash-003", customerName: "Rahul D.", rating: 5, title: "Perfect fit", body: "Same size as my old 511s.", date: daysAgo(15), verifiedPurchase: true, tags: ["True to size"] },
  { id: "rv-5", productId: "p-beau-001", customerName: "Priya R.", rating: 4, title: "Shade matched the preview", body: "Rosy Sunday looks the same as the natural-light swatch.", date: daysAgo(1), verifiedPurchase: true, tags: ["Shade matched"] },
  { id: "rv-6", productId: "p-beau-003", customerName: "Ananya K.", rating: 5, title: "Tried the mini first", body: "Bought the 10 ml mini, then the full size. No irritation after a patch test.", date: daysAgo(20), verifiedPurchase: true, tags: ["Suited me"] },
  { id: "rv-7", productId: "p-elec-002", customerName: "Priya R.", rating: 5, title: "Smooth delivery and install", body: "Two-person delivery to the 8th floor and installed the same day.", date: daysAgo(5), verifiedPurchase: true, tags: ["Installation on time"] },
  { id: "rv-8", productId: "p-elec-003", customerName: "Sanjay M.", rating: 4, title: "Great for college", body: "Fast for coding and classes. Not for heavy games, as the page said.", date: daysAgo(12), verifiedPurchase: true, tags: ["Matches 'Best for'"] },
  { id: "rv-9", productId: "p-elec-008", customerName: "Divya N.", rating: 4, title: "Grade was accurate", body: "Light marks on the frame as described; battery showed 87%.", date: daysAgo(8), verifiedPurchase: true, tags: ["Condition as described"] },
];
