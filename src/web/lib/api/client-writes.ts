import { awaitReadBarrier } from "../offline/read-barrier";

export const EARLIER_EDITS_PATIENCE_MS = 5_000;

class ChangesInProgress {
  private works = new Set<Promise<unknown>>();
  private readonly listeners = new Set<() => void>();
  private tracked = 0;

  inProgress = (): number => this.works.size;

  made = (): number => this.tracked;

  track(work: Promise<unknown>): void {
    const { works } = this;
    const settled = () => {
      if (works.delete(work)) this.notify();
    };
    this.tracked++;
    works.add(work);
    work.then(settled, settled);
    this.notify();
  }

  forget(): void {
    this.works = new Set();
    this.notify();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

export const deviceChanges = new ChangesInProgress();

export function watchForChanges(isQueueBusy: () => boolean): () => boolean {
  const startedOverChange = isQueueBusy() || deviceChanges.inProgress() > 0;
  const madeBefore = deviceChanges.made();
  return () => startedOverChange || isQueueBusy() || deviceChanges.made() !== madeBefore;
}

export function countDirectWrite<T>(send: () => Promise<T>): Promise<T> {
  const sent = send();
  deviceChanges.track(sent);
  return sent;
}

export const queueHadItsTurn = (): Promise<boolean> => awaitReadBarrier(EARLIER_EDITS_PATIENCE_MS);
