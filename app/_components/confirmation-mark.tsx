"use client";

import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;
const SPRING = { type: "spring", stiffness: 380, damping: 24 } as const;

/**
 * Confete em volta do check: ângulo, alcance e giro fixos (nada de
 * Math.random no render), com pequenas diferenças de tempo para o estouro
 * parecer solto. Só tons da identidade (verde e escuro).
 */
const PIECES = [
  { angle: -90, reach: 74, spin: 40, delay: 0, tone: "bg-primary" },
  { angle: -62, reach: 66, spin: -55, delay: 0.05, tone: "bg-[#131a15]" },
  { angle: -30, reach: 78, spin: 70, delay: 0.02, tone: "bg-emerald-400" },
  { angle: 0, reach: 70, spin: -30, delay: 0.08, tone: "bg-primary" },
  { angle: 32, reach: 76, spin: 60, delay: 0.03, tone: "bg-[#131a15]" },
  { angle: 60, reach: 64, spin: -75, delay: 0.07, tone: "bg-emerald-400" },
  { angle: 90, reach: 72, spin: 25, delay: 0.01, tone: "bg-primary" },
  { angle: 120, reach: 68, spin: -45, delay: 0.06, tone: "bg-emerald-400" },
  { angle: 150, reach: 77, spin: 80, delay: 0.04, tone: "bg-[#131a15]" },
  { angle: 180, reach: 70, spin: -20, delay: 0.09, tone: "bg-primary" },
  { angle: 208, reach: 65, spin: 50, delay: 0.02, tone: "bg-emerald-400" },
  { angle: 238, reach: 75, spin: -65, delay: 0.05, tone: "bg-[#131a15]" },
].map((piece) => {
  const radians = (piece.angle * Math.PI) / 180;
  return {
    ...piece,
    x: Math.round(Math.cos(radians) * piece.reach),
    y: Math.round(Math.sin(radians) * piece.reach),
  };
});

/**
 * Check de conclusão: o círculo entra com mola, o traço se desenha, um anel
 * pulsa uma vez e o confete estoura. Com "reduzir movimento" ligado, fica só
 * o círculo e o check, sem confete nem pulso.
 */
export function ConfirmationMark({ className }: { className?: string }) {
  const reduceMotion = useReducedMotion();

  return (
    <div className={cn("relative size-16", className)}>
      {reduceMotion ? null : (
        <>
          <motion.span
            aria-hidden
            className="bg-primary/30 absolute inset-0 rounded-full"
            initial={{ scale: 1, opacity: 0.7 }}
            animate={{ scale: 2.2, opacity: 0 }}
            transition={{ duration: 1.1, ease: EASE_OUT, delay: 0.25 }}
          />
          {PIECES.map((piece) => (
            <motion.span
              key={piece.angle}
              aria-hidden
              className={cn(
                "absolute top-1/2 left-1/2 -mt-[3px] -ml-[3px] h-[10px] w-[6px] rounded-[2px]",
                piece.tone,
              )}
              initial={{ x: 0, y: 0, scale: 0, opacity: 1, rotate: 0 }}
              animate={{
                x: piece.x,
                y: piece.y,
                scale: [0, 1.2, 1],
                opacity: [1, 1, 0],
                rotate: piece.spin,
              }}
              transition={{
                duration: 0.95,
                ease: EASE_OUT,
                delay: 0.3 + piece.delay,
              }}
            />
          ))}
        </>
      )}
      <motion.div
        className="bg-primary text-primary-foreground relative grid size-16 place-items-center rounded-full shadow-lg"
        initial={reduceMotion ? false : { scale: 0, rotate: -30 }}
        animate={{ scale: 1, rotate: 0 }}
        transition={SPRING}
      >
        <svg viewBox="0 0 24 24" className="size-8" fill="none" aria-hidden>
          <motion.path
            d="M5 12.5l4.5 4.5L19 7.5"
            stroke="currentColor"
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={reduceMotion ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.5, ease: EASE_OUT, delay: 0.3 }}
          />
        </svg>
      </motion.div>
    </div>
  );
}

/** Resumo da reserva (serviço, profissional, quando, preço) em cartão. */
export function ConfirmationSummary({
  imageUrl,
  title,
  rows,
  className,
}: {
  imageUrl?: string | null;
  title: string;
  rows: { label: string; value: string }[];
  className?: string;
}) {
  return (
    <motion.div
      className={cn(
        "bg-card w-full rounded-3xl p-4 text-left shadow-[0_12px_32px_-18px_rgba(19,26,21,0.18)]",
        className,
      )}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: EASE_OUT, delay: 0.45 }}
    >
      <div className="flex items-center gap-3">
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- vem do Cloudinary, fora dos remotePatterns de next/image
          <img
            src={imageUrl}
            alt=""
            className="size-14 shrink-0 rounded-2xl object-cover"
          />
        ) : null}
        <p className="min-w-0 text-[15px] leading-tight font-extrabold tracking-tight">
          {title}
        </p>
      </div>
      <dl className="mt-3 flex flex-col gap-2.5 border-t pt-3 text-sm">
        {rows.map(({ label, value }) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
    </motion.div>
  );
}
