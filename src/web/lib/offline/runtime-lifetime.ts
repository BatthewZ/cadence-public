export type Stop = () => void;
export type Started<T> = readonly [value: T, stop: Stop];

export class LifetimeOver extends Error {
  constructor() {
    super("This account's offline runtime has stopped");
    this.name = "LifetimeOver";
  }
}

export class Lifetime {
  private readonly stops: Stop[] = [];
  private over = false;

  isOver = (): boolean => this.over;

  keep<T>([value, stop]: Started<T>): T {
    if (this.over) {
      stop();
      throw new LifetimeOver();
    }
    this.stops.push(stop);
    return value;
  }

  async keepWhenReady<T>(starting: Promise<Started<T>>): Promise<T> {
    return this.keep(await starting);
  }

  async wait<T>(work: Promise<T>): Promise<T> {
    const result = await work;
    if (this.over) throw new LifetimeOver();
    return result;
  }

  end(): void {
    this.over = true;
    for (let stop = this.stops.pop(); stop; stop = this.stops.pop()) {
      try {
        stop();
      } catch (err) {
        console.error("[offline] couldn't stop part of the offline runtime", err);
      }
    }
  }
}
