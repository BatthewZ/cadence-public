import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { useToast } from "@/web/components/ui/ToastContext";

import type { Write, WriteOutcome } from "./define-write";

export function useWrite<Input, Reply>(write: Write<Input, Reply>) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useCallback(
    async (input: Input, onRefused?: (error: unknown) => void): Promise<WriteOutcome<Reply>> => {
      const [outcome] = await write.perform(qc, [input]);
      if (outcome.status === "refused") {
        if (onRefused) onRefused(outcome.error);
        else toast(write.refusalMessage(outcome.error), { variant: "error" });
      }
      return outcome;
    },
    [qc, toast, write]
  );
}

export function useBulkWrite<Input, Reply>(write: Write<Input, Reply>) {
  const qc = useQueryClient();
  return useCallback((inputs: readonly Input[]) => write.perform(qc, inputs), [qc, write]);
}
