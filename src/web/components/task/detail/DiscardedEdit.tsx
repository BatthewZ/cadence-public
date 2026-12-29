import { Text } from "@/web/components/ui/Text";

export function DiscardedEdit({ onRestore }: { onRestore: () => void }) {
  return (
    <Text role="status" variant="body-3" color="muted">
      Edit discarded.{" "}
      <button
        type="button"
        onClick={onRestore}
        className="cursor-pointer rounded font-semibold text-accent hover:underline focus-visible:outline-2 focus-visible:outline-border-focus"
      >
        Restore
      </button>
    </Text>
  );
}
