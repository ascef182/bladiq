"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
} from "react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { Button } from "@/app/_components/ui/button";
import {
  readAppIntroFlag,
  shouldShowAppIntro,
  subscribeAppIntroFlag,
  writeAppIntroFlag,
  type AppIntroFlag,
} from "@/lib/app-intro";

/** Imagens provisórias em public/app-intro/: trocar o arquivo mantém o nome e não exige mexer aqui. */
const SLIDES = [
  { key: "discover", image: "/app-intro/discover.svg" },
  { key: "book", image: "/app-intro/book.svg" },
  { key: "track", image: "/app-intro/track.svg" },
] as const;

const LAST_INDEX = SLIDES.length - 1;

/** No servidor não dá para saber o que o navegador guardou: não decide nada até hidratar. */
const PENDING = "pending";

function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia("(prefers-reduced-motion: reduce)");
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
}

/**
 * Introdução do app (máximo de 3 telas), só na primeira visita à raiz do
 * app.bladiq.com de quem não está conectado. Não é parte do cadastro de
 * negócios e não mexe em login, sessão nem reservas: "Começar" e "Pular"
 * apenas fecham a camada e deixam a descoberta de negócios como ela é.
 * O gesto de arrastar é a rolagem horizontal nativa com encaixe (scroll-snap),
 * que convive bem com a rolagem vertical e funciona igual com o mouse.
 */
export function AppIntroduction({
  authenticated,
  hasFilter,
}: {
  authenticated: boolean;
  hasFilter: boolean;
}) {
  const t = useTranslations("appIntro");
  const flag = useSyncExternalStore<AppIntroFlag | null | typeof PENDING>(
    subscribeAppIntroFlag,
    readAppIntroFlag,
    () => PENDING,
  );
  const [index, setIndex] = useState(0);
  const trackRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Tela de destino de uma rolagem comandada por botão/tecla: enquanto ela anda, a rolagem não reescreve o índice.
  const targetRef = useRef<number | null>(null);
  const dragRef = useRef<{ startX: number; startScroll: number } | null>(null);
  const reducedMotion = useReducedMotion();

  const open =
    flag !== PENDING && shouldShowAppIntro({ authenticated, flag, hasFilter });

  // Trava a rolagem da página de trás e leva o foco à camada enquanto ela está aberta.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  if (!open) return null;

  function goTo(target: number) {
    const track = trackRef.current;
    if (!track) return;
    const next = Math.max(0, Math.min(LAST_INDEX, target));
    targetRef.current = next;
    track.scrollTo({
      left: next * track.clientWidth,
      behavior: reducedMotion ? "auto" : "smooth",
    });
    setIndex(next);
  }

  function handleScroll() {
    const track = trackRef.current;
    if (!track || track.clientWidth === 0) return;
    const target = targetRef.current;
    if (target !== null) {
      // Chegou ao destino: devolve o controle do índice à própria rolagem.
      if (Math.abs(track.scrollLeft - target * track.clientWidth) < 2)
        targetRef.current = null;
      return;
    }
    const current = Math.round(track.scrollLeft / track.clientWidth);
    const clamped = Math.max(0, Math.min(LAST_INDEX, current));
    if (clamped !== index) setIndex(clamped);
  }

  // Dedo e trackpad já rolam o encaixe sozinhos; o mouse não, então arrastar vira rolagem aqui.
  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    const track = trackRef.current;
    if (event.pointerType !== "mouse" || event.button !== 0 || !track) return;
    dragRef.current = { startX: event.clientX, startScroll: track.scrollLeft };
    track.style.scrollSnapType = "none";
    track.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const track = trackRef.current;
    const drag = dragRef.current;
    if (!track || !drag) return;
    track.scrollLeft = drag.startScroll - (event.clientX - drag.startX);
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const track = trackRef.current;
    const drag = dragRef.current;
    if (!track || !drag) return;
    dragRef.current = null;
    track.style.scrollSnapType = "";
    const moved = event.clientX - drag.startX;
    const width = track.clientWidth;
    const base = Math.round(drag.startScroll / width);
    const threshold = width * 0.15;
    goTo(moved < -threshold ? base + 1 : moved > threshold ? base - 1 : base);
  }

  const isLast = index === LAST_INDEX;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("dialogLabel")}
      tabIndex={-1}
      className="fixed inset-0 z-[100] flex flex-col bg-[radial-gradient(120%_70%_at_50%_0%,#1d4a33_0%,#0f1a13_60%)] text-white outline-none"
      onKeyDown={(event) => {
        if (event.key === "Escape") writeAppIntroFlag("skipped");
        if (event.key === "ArrowRight") goTo(index + 1);
        if (event.key === "ArrowLeft") goTo(index - 1);
      }}
    >
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 pt-5">
          <span className="text-lg font-extrabold tracking-tight text-white">
            Bladiq
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-white/75 hover:bg-white/10 hover:text-white"
            onClick={() => writeAppIntroFlag("skipped")}
          >
            {t("skip")}
          </Button>
        </div>

        <div
          ref={trackRef}
          onScroll={handleScroll}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="flex flex-1 snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {SLIDES.map((slide, position) => (
            <section
              key={slide.key}
              aria-roledescription="slide"
              aria-label={t("position", {
                current: position + 1,
                total: SLIDES.length,
              })}
              aria-hidden={position !== index}
              className="flex w-full shrink-0 snap-center flex-col px-6 pt-2"
            >
              <div className="flex min-h-0 flex-1 items-center justify-center">
                <Image
                  src={slide.image}
                  alt={t(`slides.${slide.key}.alt`)}
                  width={320}
                  height={340}
                  unoptimized
                  priority={position === 0}
                  draggable={false}
                  className="max-h-full w-auto max-w-full select-none"
                />
              </div>
              <div className="pt-2 pb-3">
                <h2 className="mb-3 text-[32px] leading-[1.08] font-extrabold tracking-tight text-white">
                  {t(`slides.${slide.key}.title`)}
                </h2>
                <p className="text-[15.5px] leading-relaxed text-white/70">
                  {t(`slides.${slide.key}.body`)}
                </p>
              </div>
            </section>
          ))}
        </div>

        <p className="sr-only" aria-live="polite">
          {t("position", { current: index + 1, total: SLIDES.length })}
        </p>

        <div className="flex items-center justify-between px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <div className="flex gap-2" aria-hidden>
            {SLIDES.map((slide, position) => (
              <span
                key={slide.key}
                className={`h-2 rounded-full transition-all ${position === index ? "w-6 bg-emerald-400" : "w-2 bg-white/25"}`}
              />
            ))}
          </div>
          <Button
            type="button"
            size="lg"
            className="min-w-[150px]"
            onClick={() =>
              isLast ? writeAppIntroFlag("done") : goTo(index + 1)
            }
          >
            {isLast ? t("start") : t("next")}
          </Button>
        </div>
      </div>
    </div>
  );
}
