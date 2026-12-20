/** Remembers where each ball has just been, so that a streak can be drawn behind it. */
export const TRAIL_TIME = 220; // ms

export class Trails {
  #paths = new Map(); // ball id -> [{ x, y, time }], oldest first

  /** Call once per frame. A ball that has left keeps its streak until it fades. */
  record(balls, now) {
    for (const { id, x, y } of balls) {
      if (!this.#paths.has(id)) this.#paths.set(id, []);
      this.#paths.get(id).push({ x, y, time: now });
    }
    for (const [id, path] of this.#paths) {
      while (path.length && now - path[0].time > TRAIL_TIME) path.shift();
      if (!path.length) this.#paths.delete(id);
    }
  }

  clear() { this.#paths.clear(); }

  /** Short straight pieces, each with its strength from 0 (about to go) to 1. */
  *pieces(now) {
    for (const path of this.#paths.values()) {
      for (let i = 1; i < path.length; i++) {
        yield { from: path[i - 1], to: path[i], strength: 1 - (now - path[i].time) / TRAIL_TIME };
      }
    }
  }
}
