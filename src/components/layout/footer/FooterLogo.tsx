"use client";

import React from "react";
import { Logo } from "../Logo";

export function FooterLogo() {
  return (
    <Logo
      light
      size="lg"
      variant="stacked"
      href="/shop"
      className="group transition-transform hover:scale-[1.02] active:scale-[0.98]"
    />
  );
}
