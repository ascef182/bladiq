"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

export interface PromoSlide {
  id: string;
  eyebrow: string;
  title: string;
  cta: string;
  href: string;
  imageUrl: string | null;
}

const AUTOPLAY_MS = 5200;

/**
 * Cartão de destaque que desliza sozinho (o espaço de marketing e, mais
 * adiante, de cupons). Rolagem com snap nativo: funciona com o dedo, com o
 * mouse e com o teclado. O avanço automático pausa quando a pessoa toca ou
 * passa o mouse e não existe com "reduzir movimento" ligado.
 */
export function PromoCarousel({
  slides,
  label,
  dotLabel,
}: {
  slides: PromoSlide[];
  label: string;
  /** Texto com {n} para o rótulo de cada bolinha. */
  dotLabel: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const reduceMotion = useReducedMotion();

  const goTo = useCallback(
    (next: number) => {
      const track = trackRef.current;
      if (!track) return;
      const target = (next + slides.length) % slides.length;
      track.scrollTo({ left: target * track.clientWidth, behavior: "smooth" });
    },
    [slides.length],
  );

  useEffect(() => {
    if (paused || reduceMotion || slides.length < 2) return;
    const id = window.setInterval(() => goTo(index + 1), AUTOPLAY_MS);
    return () => window.clearInterval(id);
  }, [index, paused, reduceMotion, slides.length, goTo]);

  function handleScroll() {
    const track = trackRef.current;
    if (!track || track.clientWidth === 0) return;
    setIndex(Math.round(track.scrollLeft / track.clientWidth));
  }

  return (
    <section
      aria-roledescription="carousel"
      aria-label={label}
      className="relative"
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onTouchStart={() => setPaused(true)}
      onTouchEnd={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      <div
        ref={trackRef}
        onScroll={handleScroll}
        className="flex snap-x snap-mandatory overflow-x-auto rounded-[28px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {slides.map((slide, position) => (
          <a
            key={slide.id}
            href={slide.href}
            aria-roledescription="slide"
            aria-hidden={position !== index}
            tabIndex={position === index ? 0 : -1}
            className="group relative block min-h-[196px] w-full shrink-0 snap-center overflow-hidden bg-[#131a15] text-white"
          >
            {slide.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- vem do Cloudinary, fora dos remotePatterns de next/image
              <img
                src={slide.imageUrl}
                alt=""
                draggable={false}
                className="absolute inset-0 size-full object-cover object-right transition-transform duration-700 group-hover:scale-105"
              />
            ) : (
              <div className="absolute inset-0 bg-[radial-gradient(90%_120%_at_85%_0%,#27774f_0%,#102017_70%)]" />
            )}
            <div className="absolute inset-0 bg-gradient-to-r from-[#0d150f] via-[#0d150f]/80 to-[#0d150f]/10" />
            <div className="relative flex h-full flex-col items-start justify-between gap-4 p-5">
              <div className="max-w-[68%]">
                <p className="mb-1.5 text-[11px] font-bold tracking-[0.16em] text-emerald-300 uppercase">
                  {slide.eyebrow}
                </p>
                <p
                  data-slot="promo-title"
                  className="text-[22px] leading-[1.1] font-extrabold tracking-tight"
                >
                  {slide.title}
                </p>
              </div>
              <span
                data-slot="promo-cta"
                className="bg-primary inline-flex w-fit items-center whitespace-nowrap gap-1.5 rounded-full px-4 py-2.5 text-[13px] font-bold shadow-lg transition-transform group-hover:translate-x-0.5">
                {slide.cta}
                <ArrowUpRight
                  className="size-3.5"
                  strokeWidth={2.6}
                  aria-hidden
                />
              </span>
            </div>
          </a>
        ))}
      </div>

      {slides.length > 1 ? (
        <div className="mt-3 flex justify-center gap-1.5">
          {slides.map((slide, position) => (
            <button
              key={slide.id}
              type="button"
              aria-label={dotLabel.replace("{n}", String(position + 1))}
              aria-current={position === index}
              onClick={() => goTo(position)}
              className="grid h-5 place-items-center px-0.5"
            >
              <span
                className={cn(
                  "h-1.5 rounded-full transition-all duration-300",
                  position === index
                    ? "bg-primary w-6"
                    : "bg-foreground/20 w-1.5",
                )}
              />
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
