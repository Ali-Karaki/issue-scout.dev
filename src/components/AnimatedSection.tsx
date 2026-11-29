"use client";

import { motion } from "motion/react";
import { useReducedMotion } from "motion/react";
import {
  fadeInUp,
  fadeInUpReduced,
  staggerContainer,
  staggerItem,
  staggerItemFade,
  defaultTransition,
} from "@/lib/animations";
import { useHydrated } from "@/hooks/use-hydrated";

interface AnimatedSectionProps {
  children: React.ReactNode;
  className?: string;
  /** Use stagger for container with multiple children to animate */
  stagger?: boolean;
  /** Delay before animation starts (seconds) */
  delay?: number;
}

export function AnimatedSection({
  children,
  className,
  stagger = false,
  delay = 0,
}: AnimatedSectionProps) {
  const hydrated = useHydrated();
  const reduceMotion = useReducedMotion();
  // Server and hydration render must agree, so ignore the media query until hydrated.
  const variants = hydrated && reduceMotion ? fadeInUpReduced : fadeInUp;
  // Server-rendered content starts visible (no hidden flash, no remount after
  // hydration); sections mounted on client navigation still animate in.
  const initial = hydrated ? "hidden" : false;

  if (stagger) {
    return (
      <motion.div
        className={className}
        variants={staggerContainer}
        initial={initial}
        animate="visible"
        transition={{
          ...defaultTransition,
          delayChildren: delay,
        }}
      >
        {children}
      </motion.div>
    );
  }

  return (
    <motion.div
      className={className}
      variants={variants}
      initial={initial}
      animate="visible"
      transition={{
        ...defaultTransition,
        delay,
      }}
    >
      {children}
    </motion.div>
  );
}

interface AnimatedItemProps {
  children: React.ReactNode;
  className?: string;
  /** Use fade-only variant (no y) for items inside stagger container */
  fadeOnly?: boolean;
}

export function AnimatedItem({
  children,
  className,
  fadeOnly = false,
}: AnimatedItemProps) {
  const variants = fadeOnly ? staggerItemFade : staggerItem;

  return (
    <motion.div className={className} variants={variants}>
      {children}
    </motion.div>
  );
}
