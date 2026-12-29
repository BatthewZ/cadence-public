import type { ReactNode } from "react";

import { Text } from "@/web/components/ui/Text";

export function FieldProblem({ id, children }: { id: string; children: ReactNode }) {
  return (
    <Text id={id} role="alert" variant="body-3" className="px-r5 pt-r6 text-status-error">
      {children}
    </Text>
  );
}
