import { apiRequest } from "./http";
import { toast } from "@/components/ui/primitives";

export function joinWaitlistApi(input: { product: string; size?: string; colour?: string }) {
  return apiRequest<{ status: string }>("POST", "/me/waitlist", input);
}

/** Saves a real "tell me when it's back" request; the toast reports what the server did. */
export async function notifyWhenBackInStock(
  input: { product: string; size?: string; colour?: string },
  where: string
): Promise<boolean> {
  const res = await joinWaitlistApi(input);
  toast(
    res.ok
      ? `Saved. We'll tell you when it's back in ${where}.`
      : "Please sign in to get a back-in-stock alert."
  );
  return res.ok;
}

export function createRentEnquiryApi(input: {
  product: string;
  size?: string;
  startDate?: string;
  returnDate?: string;
  note?: string;
}) {
  return apiRequest<{ enquiryCode: string; whatsappUrl: string | null }>("POST", "/me/rent-enquiries", input);
}
