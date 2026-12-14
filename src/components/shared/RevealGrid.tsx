"use client";

import React from "react";
import { motion } from "framer-motion";

/**
 * Product grid whose cards fade and rise in gently as they scroll into view.
 * Honours the user's reduced-motion setting through the layout's MotionConfig.
 */
export function RevealGrid({
  className,
  columns = 4,
  children,
}: {
  className: string;
  /** Used only to stagger cards in the same row. */
  columns?: number;
  children: React.ReactNode;
}) {
  const items = React.Children.toArray(children);
  return (
    <div className={className}>
      {items.map((child, i) => (
        <motion.div
          key={(React.isValidElement(child) && child.key) || i}
          className="h-full min-w-0"
          initial={{ opacity: 0, y: 14 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "0px 0px -40px 0px" }}
          transition={{ duration: 0.35, ease: "easeOut", delay: (i % columns) * 0.05 }}
        >
          {child}
        </motion.div>
      ))}
    </div>
  );
}
