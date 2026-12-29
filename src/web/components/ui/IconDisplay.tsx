import { type LucideIcon } from "lucide-react";
import { type ComponentPropsWithRef, forwardRef } from "react";

import { getIconComponent } from "@/web/lib/icon-map";
import { cn } from "@/web/util/style/style";

type IconDisplayProps = {
  name: string | null | undefined;
  fallback?: LucideIcon;
  size?: number;
} & Omit<ComponentPropsWithRef<"span">, "children">;

function ResolvedIcon({ icon: Icon, size }: { icon: LucideIcon; size: number }) {
  return <Icon size={size} />;
}

export const IconDisplay = forwardRef<HTMLSpanElement, IconDisplayProps>(function IconDisplay(
  { name, fallback, size = 20, className, ...props },
  ref
) {
  const Icon = getIconComponent(name) ?? fallback;
  if (!Icon) return null;

  return (
    <span
      ref={ref}
      className={cn("inline-flex shrink-0 items-center justify-center", className)}
      {...props}
    >
      <ResolvedIcon icon={Icon} size={size} />
    </span>
  );
});
