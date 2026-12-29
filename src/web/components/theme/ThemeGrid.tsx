import { Check } from "lucide-react";

import { type Theme, THEMES } from "@/shared/types/theme";
import { Text } from "@/web/components/ui/Text";
import { THEME_LABELS, THEME_PALETTES } from "@/web/lib/theme-constants";

interface ThemeGridProps {
  activeTheme: Theme | null;
  onSelect: (theme: Theme) => void;
  disabled?: boolean;
  highlightedTheme?: Theme;
}

export function ThemeGrid({
  activeTheme,
  onSelect,
  disabled = false,
  highlightedTheme,
}: ThemeGridProps) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-7 gap-3">
      {THEMES.map((t) => {
        const isActive = activeTheme === t;
        const isHighlighted = !isActive && highlightedTheme === t;
        return (
          <button
            key={t}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(t)}
            className={`
              relative flex flex-col items-center gap-2 rounded-lg border p-3
              transition-all duration-fast cursor-pointer
              hover:shadow-md hover:-translate-y-0.5
              focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2
              ${
                isActive
                  ? "border-accent bg-accent-subtle shadow-sm"
                  : isHighlighted
                    ? "border-accent/40 bg-surface-0"
                    : "border-border-default bg-surface-0 hover:border-accent/30"
              }
            `}
          >
            <div
              className="w-full h-6 rounded-md overflow-hidden border border-border-default shadow-sm flex"
              aria-hidden="true"
            >
              {THEME_PALETTES[t].map((color, ci) => (
                <span key={ci} className="flex-1 h-full" style={{ backgroundColor: color }} />
              ))}
            </div>
            <Text
              variant="body-3"
              weight={isActive ? "semibold" : undefined}
              className={isActive ? "text-accent" : ""}
            >
              {THEME_LABELS[t]}
            </Text>
            {isActive && (
              <div className="absolute top-1.5 right-1.5">
                <Check size={14} className="text-accent" />
              </div>
            )}
            {isHighlighted && (
              <Text variant="body-3" color="muted" className="text-[0.625rem]">
                inherited
              </Text>
            )}
          </button>
        );
      })}
    </div>
  );
}
