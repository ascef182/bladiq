"use client";

import { motion, useReducedMotion } from "motion/react";

/**
 * Fade + slide sutil ao entrar na tela (uma vez só). Puramente decorativo —
 * não depende de hover (funciona igual em touch) e respeita
 * prefers-reduced-motion, mostrando o conteúdo direto sem animação.
 *
 * A árvore e o `initial` são os mesmos com ou sem redução de movimento: o
 * servidor não conhece a preferência e já manda opacity:0, e o React não
 * remove esse estilo se o cliente trocar de elemento. Só a duração muda.
 */
export function Reveal({
  children,
  delay = 0,
  className,
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-80px" }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.5, delay, ease: "easeOut" }
      }
    >
      {children}
    </motion.div>
  );
}
