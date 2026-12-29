/** Motion that keeps its speed. The two numbers are those of SwiftUI's
 * Spring(duration:bounce:): stiffness (2π/d)², damping 4π(1−b)/d, mass 1. */
export const calm = matchMedia('(prefers-reduced-motion: reduce)');

export class Spring {
  value: number;
  speed = 0;
  goal: number;
  moving = false;
  #stiffness = 0;
  #damping = 0;
  #time = 0;
  #done?: () => void;
  #draw: (value: number, speed: number) => void;

  constructor(value: number, draw: (value: number, speed: number) => void, duration = 0.4, bounce = 0.15) {
    this.value = this.goal = value;
    this.#draw = draw;
    this.feel(duration, bounce);
  }

  feel(duration: number, bounce: number) {
    const pace = (2 * Math.PI) / duration;
    this.#stiffness = pace * pace;
    this.#damping = 2 * (1 - bounce) * pace;
    return this;
  }

  /** At once, without a way there. */
  set(value: number) {
    this.value = this.goal = value;
    this.speed = 0;
    this.moving = false;
    this.#done = undefined;
    this.#draw(value, 0);
  }

  /** From where it is, with the speed it has. A new goal replaces the old one. */
  to(goal: number, done?: () => void) {
    this.goal = goal;
    this.#done = done;
    if (calm.matches) { this.set(goal); done?.(); return; }
    if (this.moving) return;
    this.moving = true;
    this.#time = 0;
    requestAnimationFrame(this.#step);
  }

  #step = (now: number) => {
    if (!this.moving) return;
    // A late frame covers the time that passed, in steps small enough to stay true.
    const left = this.#time ? Math.min((now - this.#time) / 1000, 0.1) : 1 / 60, steps = Math.ceil(left * 240), part = left / steps;
    this.#time = now;
    for (let step = 0; step < steps; step++) {
      this.speed += (-this.#stiffness * (this.value - this.goal) - this.#damping * this.speed) * part;
      this.value += this.speed * part;
    }
    const size = Math.max(1, Math.abs(this.goal));
    if (Math.abs(this.value - this.goal) < 0.002 * size && Math.abs(this.speed) < 0.02 * size) {
      const done = this.#done;
      this.set(this.goal);
      done?.();
      return;
    }
    this.#draw(this.value, this.speed);
    requestAnimationFrame(this.#step);
  };
}

/** Pulled past its end, a thing follows less and less. */
export const rubber = (over: number, room: number) => Math.sign(over) * (1 - 1 / ((Math.abs(over) * 0.55) / room + 1)) * room;
