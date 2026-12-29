export const LONGEST_WAIT_MS = 60_000;

type Barrier = () => Promise<void>;

let barrier: Barrier | null = null;

export function setReadBarrier(next: Barrier | null): void {
  barrier = next;
}

export function awaitReadBarrier(patienceMs = LONGEST_WAIT_MS): Promise<boolean> {
  if (!barrier) return Promise.resolve(true);
  const isLifted = barrier().then(() => true);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(false), patienceMs);
    void isLifted.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
