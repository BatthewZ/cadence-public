import { useOnlineOnly } from "@/web/components/sync/use-online-only";
import { Button } from "@/web/components/ui/Button";
import { Tooltip } from "@/web/components/ui/Tooltip";
import { PROJECT_CREATION_DENIED_HINT, useWorkspacePermissions } from "@/web/hooks/use-permissions";

interface NewProjectButtonProps {
  onClick: () => void;
  label?: string;
  disabled?: boolean;
}

export function NewProjectButton({
  onClick,
  label = "+ New Project",
  disabled = false,
}: NewProjectButtonProps) {
  const { canCreateProject } = useWorkspacePermissions();
  const onlineOnly = useOnlineOnly();
  const refusal = canCreateProject ? onlineOnly.title : PROJECT_CREATION_DENIED_HINT;

  const button = (
    <Button onClick={onClick} disabled={disabled || refusal !== undefined}>
      {label}
    </Button>
  );

  if (refusal === undefined) return button;

  return (
    <Tooltip content={refusal}>
      <span className="inline-flex cursor-not-allowed">{button}</span>
    </Tooltip>
  );
}
