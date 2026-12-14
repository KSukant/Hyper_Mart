export type AccountSlug = "addresses" | "subscriptions" | "rewards" | "fit-profile" | "beauty-routine" | "devices";

export const ACCOUNT_SECTIONS: Record<AccountSlug, string> = {
  addresses: "Saved addresses",
  subscriptions: "My subscriptions",
  rewards: "HyperMart Rewards",
  "fit-profile": "Fit profile",
  "beauty-routine": "My beauty routine",
  devices: "My devices",
};
