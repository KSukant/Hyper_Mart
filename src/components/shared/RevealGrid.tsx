"use client";

import React, { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";

interface RevealGridProps {
  /** Widest column count, used only to stagger cards in the same row. */
  columns: number;
  className: string;
  children: React.ReactNode;
}

/** Long grids render this many cards first and add more as the user nears the end. */
const PAGE = 48;
const PAGINATE_ABOVE = 60;

/**
 * Product grid whose cards fade in gently (once) as they scroll into view.
 * Cards use content-visibility: auto so off-screen cards cost no layout/paint,
 * and grids over 60 items are rendered a page at a time.
 */
export function RevealGrid({ columns, className, children }: RevealGridProps) {
  const items = React.Children.toArray(children);
  const paginate = items.length > PAGINATE_ABOVE;
  const [limit, setLimit] = useState(PAGE);
  const sentinel = useRef<HTMLDivElement>(null);
  const shown = paginate ? items.slice(0, limit) : items;
  const hasMore = paginate && limit < items.length;

  // Reset when the list changes (new filter/sort).
  useEffect(() => { setLimit(PAGE); }, [items.length]);

  useEffect(() => {
    if (!hasMore || !sentinel.current) return;
    const io = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) setLimit((l) => l + PAGE); },
      { rootMargin: "600px 0px" },
    );
    io.observe(sentinel.current);
    return () => io.disconnect();
  }, [hasMore, limit]);

  return (
    <>
      <div className={className}>
        {shown.map((child, i) => (
          <motion.div
            key={React.isValidElement(child) && child.key != null ? child.key : i}
            className="min-w-0 [content-visibility:auto] [contain-intrinsic-size:auto_420px]"
            // The first two rows are on screen at load: paint them from the server HTML.
            initial={i < columns * 2 ? false : { opacity: 0, y: 12 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "0px 0px -40px 0px" }}
            transition={{ duration: 0.35, ease: "easeOut", delay: (i % columns) * 0.04 }}
          >
            {child}
          </motion.div>
        ))}
      </div>
      {hasMore && (
        <div ref={sentinel} className="mt-6 flex justify-center">
          <button
            type="button"
            onClick={() => setLimit((l) => l + PAGE)}
            className="h-11 rounded-full border border-black/10 bg-white px-5 text-sm font-bold"
          >
            Show more ({shown.length} of {items.length})
          </button>
        </div>
      )}
    </>
  );
}
