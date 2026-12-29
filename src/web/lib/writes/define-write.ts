import { notifyManager, type QueryClient, type QueryKey } from "@tanstack/react-query";

import { ApiError } from "@/web/lib/api/client";
import { sendWrites, type WriteResult } from "@/web/lib/offline/send-write";
import { remoteRefreshFor } from "@/web/lib/remote-refresh";

import type { TypedRequest } from "./endpoints";
import { findTooLong, type TextLimits } from "./text-limits";

export interface Applied {
  undo: () => void;
}

export interface WriteDefinition<Input, Reply, A extends Applied> {
  request: (input: Input) => TypedRequest<Reply>;
  apply: (qc: QueryClient, input: Input) => A;
  settle: (qc: QueryClient, sent: { reply: Reply; input: Input; applied: A }) => void;
  stale: (input: Input, answer: "sent" | "refused") => QueryKey[];
  refused: string | ((error: unknown) => string);
  texts?: TextLimits;
}

export type WriteOutcome<Reply> =
  { status: "sent"; reply: Reply } | { status: "queued" } | { status: "refused"; error: unknown };

export interface Write<Input, Reply> {
  refusalMessage: (error: unknown) => string;
  perform: (qc: QueryClient, inputs: readonly Input[]) => Promise<WriteOutcome<Reply>[]>;
}

export function defineWrite<Input, Reply, A extends Applied>(
  definition: WriteDefinition<Input, Reply, A>
): Write<Input, Reply> {
  const { request, apply, settle, stale, refused, texts = {} } = definition;

  async function finish(
    qc: QueryClient,
    input: Input,
    applied: A,
    answer: Promise<WriteResult<Reply>>
  ): Promise<WriteOutcome<Reply>> {
    let result: WriteResult<Reply>;
    try {
      result = await answer;
    } catch (error) {
      notifyManager.batch(() => applied.undo());
      remoteRefreshFor(qc).refresh(...stale(input, "refused"));
      return { status: "refused", error };
    }
    if (result.status === "queued") return result;
    const reply = result.data;
    notifyManager.batch(() => settle(qc, { reply, input, applied }));
    remoteRefreshFor(qc).refresh(...stale(input, "sent"));
    return { status: "sent", reply };
  }

  function send(
    qc: QueryClient,
    writes: { input: Input; built: TypedRequest<Reply> }[]
  ): Promise<WriteOutcome<Reply>>[] {
    const applied = notifyManager.batch(() => writes.map(({ input }) => apply(qc, input)));
    const answers = sendWrites<Reply>(writes.map(({ built }) => built));
    return writes.map(({ input }, i) => finish(qc, input, applied[i], answers[i]));
  }

  return {
    refusalMessage: (error) => {
      if (typeof refused === "function") return refused(error);
      const gotNoAnswer = error instanceof ApiError && error.status === 0;
      return gotNoAnswer ? error.message : refused;
    },
    perform: (qc, inputs) => {
      const writes = inputs.map((input) => {
        const built = request(input);
        return { input, built, tooLong: findTooLong(built.body, texts) };
      });
      const sendable = writes.filter(({ tooLong }) => !tooLong);
      const sending = sendable.length === 0 ? [] : send(qc, sendable);
      return Promise.all(
        writes.map(async (write): Promise<WriteOutcome<Reply>> => {
          if (write.tooLong) return { status: "refused", error: write.tooLong };
          return sending[sendable.indexOf(write)];
        })
      );
    },
  };
}
