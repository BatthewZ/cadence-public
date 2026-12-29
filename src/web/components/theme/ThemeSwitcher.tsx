import { Palette, RotateCcw } from "lucide-react";

import { type Theme, THEMES } from "@/shared/types/theme";
import { DropdownMenu } from "@/web/components/ui/DropdownMenu";
import { Spinner } from "@/web/components/ui/Spinner";
import { Tooltip } from "@/web/components/ui/Tooltip";
import { useThemeControl } from "@/web/contexts/ThemeControlContext";
import { useTheme } from "@/web/hooks/use-theme";
import { THEME_LABELS, THEME_SWATCHES } from "@/web/lib/theme-constants";
import { cn } from "@/web/util/style/style";

interface ThemeSwitcherProps {
  className?: string;
}

export function ThemeSwitcher({ className }: ThemeSwitcherProps) {
  const themeControl = useThemeControl();
  const { theme: localTheme, setTheme: setLocalTheme } = useTheme();

  if (themeControl && !themeControl.canEdit) {
    return null;
  }

  const currentTheme: Theme = themeControl ? themeControl.effectiveTheme : localTheme;
  const handleSetTheme = themeControl ? (t: Theme) => themeControl.setTheme(t) : setLocalTheme;

  const scopeLabel = themeControl
    ? themeControl.scope === "project"
      ? "Project Theme"
      : "Workspace Theme"
    : "Theme";

  const isPending = themeControl?.isPending ?? false;

  const showResetOption = themeControl?.scope === "project" && themeControl.hasProjectOverride;

  const themeIndexOffset = showResetOption ? 1 : 0;

  return (
    <DropdownMenu placement="bottom-end">
      <Tooltip content={`Theme: ${THEME_LABELS[currentTheme]}`} placement="bottom">
        <DropdownMenu.Trigger
          className={cn("theme-switcher-trigger", className)}
          aria-label={`Theme: ${THEME_LABELS[currentTheme]}`}
        >
          <span
            className="theme-switcher-swatch"
            style={{ backgroundColor: THEME_SWATCHES[currentTheme] }}
          />
          <span className="theme-switcher-label">{THEME_LABELS[currentTheme]}</span>
          {isPending ? <Spinner size="sm" className="size-3.5" /> : <Palette size={14} />}
        </DropdownMenu.Trigger>
      </Tooltip>

      <DropdownMenu.Content>
        <DropdownMenu.Label>{scopeLabel}</DropdownMenu.Label>

        {showResetOption && (
          <>
            <DropdownMenu.Item
              index={0}
              onSelect={() => themeControl.setTheme(null)}
              icon={<RotateCcw size={14} />}
            >
              Use Workspace Theme
            </DropdownMenu.Item>
            <DropdownMenu.Divider />
          </>
        )}

        {THEMES.map((t, i) => (
          <DropdownMenu.Item
            key={t}
            index={i + themeIndexOffset}
            onSelect={() => handleSetTheme(t)}
            className={cn(currentTheme === t && "theme-switcher-item--active")}
            icon={
              <span
                className="theme-switcher-swatch"
                style={{ backgroundColor: THEME_SWATCHES[t] }}
              />
            }
          >
            {THEME_LABELS[t]}
          </DropdownMenu.Item>
        ))}
      </DropdownMenu.Content>
    </DropdownMenu>
  );
}
