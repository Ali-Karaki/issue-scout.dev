"use client";

import { motion } from "motion/react";
import { useReducedMotion } from "motion/react";
import { useHydrated } from "@/hooks/use-hydrated";
import { fadeInUp, fadeInUpReduced, defaultTransition } from "@/lib/animations";

interface PageTransitionProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * Fades pages in on client-side navigation. On the first (server-rendered)
 * load it starts in the visible state, so SSR content is painted immediately
 * and is not remounted or hidden after hydration.
 */
export function PageTransition({ children, className }: PageTransitionProps) {
  const hydrated = useHydrated();
  const reduceMotion = useReducedMotion();
  // Server and hydration render must agree, so ignore the media query until hydrated.
  const variants = hydrated && reduceMotion ? fadeInUpReduced : fadeInUp;

  return (
    <motion.div
      className={className}
      variants={variants}
      initial={hydrated ? "hidden" : false}
      animate="visible"
      transition={defaultTransition}
    >
      {children}
    </motion.div>
  );
}
