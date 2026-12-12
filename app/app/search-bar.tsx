"use client";

import { SearchIcon, SlidersHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button } from "@/app/_components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/app/_components/ui/sheet";
import { cn } from "@/lib/utils";

export interface SearchLabels {
  placeholder: string;
  filters: string;
  filtersCategory: string;
  filtersApply: string;
  filtersClear: string;
  categoriesAll: string;
}

function buildHref(query: string, category: string) {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (category) params.set("category", category);
  const qs = params.toString();
  return qs ? `/?${qs}` : "/";
}

/**
 * Busca em pílula + botão redondo de filtros ao lado. A busca e os filtros
 * viram parâmetros da URL (q, category), então o resultado é compartilhável
 * e o servidor continua sendo quem consulta.
 */
export function AppSearchBar({
  labels,
  initialQuery,
  activeCategory,
  categories,
}: {
  labels: SearchLabels;
  initialQuery?: string;
  activeCategory?: string;
  categories: { value: string; label: string }[];
}) {
  const router = useRouter();
  const [value, setValue] = useState(initialQuery ?? "");
  const [open, setOpen] = useState(false);
  const [draftCategory, setDraftCategory] = useState(activeCategory ?? "");

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    router.push(buildHref(value.trim(), activeCategory ?? ""));
  }

  function applyFilters(category: string) {
    setOpen(false);
    router.push(buildHref(value.trim(), category));
  }

  return (
    <div className="flex items-center gap-3">
      <form
        onSubmit={handleSubmit}
        role="search"
        className="bg-card flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-full pr-2 pl-4 shadow-sm"
      >
        <SearchIcon
          className="text-muted-foreground size-[18px] shrink-0"
          aria-hidden
        />
        <input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={labels.placeholder}
          aria-label={labels.placeholder}
          enterKeyHint="search"
          className="placeholder:text-muted-foreground h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none"
        />
        <Button
          type="submit"
          size="icon"
          className="size-9 shrink-0 rounded-full"
        >
          <SearchIcon className="size-4" />
          <span className="sr-only">{labels.placeholder}</span>
        </Button>
      </form>

      <Sheet
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setDraftCategory(activeCategory ?? "");
        }}
      >
        <SheetTrigger asChild>
          <button
            type="button"
            aria-label={labels.filters}
            className="bg-card relative grid size-12 shrink-0 place-items-center rounded-full shadow-sm transition-transform active:scale-95"
          >
            <SlidersHorizontal
              className="size-5"
              strokeWidth={2.1}
              aria-hidden
            />
            {activeCategory ? (
              <span className="bg-primary ring-card absolute top-2.5 right-2.5 size-2.5 rounded-full ring-2" />
            ) : null}
          </button>
        </SheetTrigger>
        <SheetContent
          side="bottom"
          className="mx-auto max-w-[480px] rounded-t-[28px] p-0"
        >
          <SheetHeader className="px-6 pt-6">
            <SheetTitle className="text-lg font-extrabold tracking-tight">
              {labels.filters}
            </SheetTitle>
          </SheetHeader>
          <div className="px-6 pb-2">
            <p className="text-muted-foreground mb-3 text-[13px] font-bold tracking-[0.14em] uppercase">
              {labels.filtersCategory}
            </p>
            <div className="flex flex-wrap gap-2">
              {[{ value: "", label: labels.categoriesAll }, ...categories].map(
                (category) => (
                  <button
                    key={category.value || "all"}
                    type="button"
                    aria-pressed={draftCategory === category.value}
                    onClick={() => setDraftCategory(category.value)}
                    className={cn(
                      "rounded-full px-4 py-2.5 text-[13.5px] font-bold transition-colors",
                      draftCategory === category.value
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "bg-muted text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {category.label}
                  </button>
                ),
              )}
            </div>
          </div>
          <div className="flex gap-3 px-6 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            <Button
              type="button"
              variant="outline"
              className="h-12 flex-1 rounded-full"
              onClick={() => applyFilters("")}
            >
              {labels.filtersClear}
            </Button>
            <Button
              type="button"
              className="h-12 flex-[1.4] rounded-full"
              onClick={() => applyFilters(draftCategory)}
            >
              {labels.filtersApply}
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
