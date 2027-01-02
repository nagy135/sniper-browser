/** A tap lands and lifts at once, a real press stays down longer */
const PRESS_MS = 60;
/** Pressing a touchpad drags the finger along: hold the aim still until the round is away */
const PRESS_FREEZE_MS = 180;

/** Keyboard, mouse, touchpad and pointer-lock state. Edge-triggered presses are consumed once per frame. */
export class Input {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  dx = 0;
  dy = 0;
  wheel = 0;
  locked = false;
  private releasing: Promise<void> | null = null;
  enabled = false;
  touchpad = false;
  private pressTimer = 0;
  private frozenUntil = 0;
  /** In play while the browser still keeps the pointer: it refuses to hand it over on Escape and shortly after a release. Moving the mouse aims all the same. */
  private loose = false;
  private asking = false;
  private refused = false;
  /** Automated runs have no pointer lock. */
  virtual = false;
  onLockLost: (() => void) | null = null;
  onKey: ((code: string) => void) | null = null;

  constructor(private readonly element: HTMLElement) {
    addEventListener('keydown', (e) => {
      if (this.enabled && ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace', 'Tab', 'ControlLeft', 'AltLeft'].includes(e.code)) e.preventDefault();
      if (!e.repeat) {
        this.down.add(e.code);
        this.pressed.add(e.code);
        this.onKey?.(e.code);
      } else if (e.code.startsWith('Arrow')) this.pressed.add(e.code);
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
    addEventListener('mousedown', (e) => {
      if (!this.active) return;
      // This click captures the pointer, it must not fire. Where the browser never allows that, the next one does.
      if (this.free && !this.refused) return;
      this.down.add(`Mouse${e.button}`);
      if (this.touchpad && e.button === 0) {
        // A tap while repositioning the finger must not fire
        this.frozenUntil = performance.now() + PRESS_FREEZE_MS;
        clearTimeout(this.pressTimer);
        this.pressTimer = window.setTimeout(() => this.active && this.down.has('Mouse0') && this.pressed.add('Mouse0'), PRESS_MS);
        return;
      }
      this.pressed.add(`Mouse${e.button}`);
    });
    addEventListener('mouseup', (e) => {
      this.down.delete(`Mouse${e.button}`);
      if (this.touchpad && e.button === 0) this.frozenUntil = Math.min(this.frozenUntil, performance.now() + 60);
    });
    addEventListener('contextmenu', (e) => this.enabled && e.preventDefault());
    addEventListener('mousemove', (e) => {
      if (!this.active) return;
      // Chrome occasionally reports a huge spurious delta after a lock change.
      if (Math.abs(e.movementX) > 600 || Math.abs(e.movementY) > 600) return;
      if (this.touchpad && performance.now() < this.frozenUntil) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    addEventListener('wheel', (e) => this.active && !this.touchpad && (this.wheel += Math.sign(e.deltaY)), { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.element;
      this.showCursor();
      if (!this.locked) {
        this.down.clear();
        if (this.enabled) this.onLockLost?.();
      }
    });
  }

  /** Listens only in touchpad mode: a wheel listener that may cancel costs the browser its fast path. */
  setTouchpad(on: boolean): void {
    if (on === this.touchpad) return;
    this.touchpad = on;
    this.frozenUntil = 0;
    clearTimeout(this.pressTimer);
    if (on) addEventListener('wheel', this.onFingers, { passive: false });
    else removeEventListener('wheel', this.onFingers);
  }

  /** Two fingers: scrolling and pinching (sent as ctrl + wheel) zoom in proportion to the movement */
  private readonly onFingers = (e: WheelEvent): void => {
    if (!this.active) return;
    e.preventDefault(); // no page zoom, no swipe back
    const pixels = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaY;
    this.wheel += pixels * (e.ctrlKey ? 0.085 : 0.014);
  };

  get active(): boolean {
    return this.enabled && (this.locked || this.virtual || this.loose);
  }

  /** In play without the pointer */
  get free(): boolean {
    return this.enabled && this.loose && !this.locked && !this.virtual;
  }

  /** Start or stop listening. Play goes on without the pointer until `capture()` gets it. */
  listen(on: boolean): void {
    this.enabled = this.loose = on;
    this.refused = false;
    this.showCursor();
  }

  /** A click or a key in play: take the pointer if the browser has not given it yet */
  async capture(click: boolean): Promise<void> {
    if (!this.free || this.asking) return;
    this.asking = true;
    await this.lock();
    this.asking = false;
    if (!this.enabled) this.unlock(); // paused in the meantime
    else if (click) this.refused = !this.locked;
  }

  private showCursor(): void {
    if (this.element.style) this.element.style.cursor = this.free ? 'none' : '';
  }

  async lock(): Promise<void> {
    if (this.virtual) return;
    // A quick second Tab may arrive before the browser finishes releasing
    // the pointer. Reacquire only after the old lock has really gone.
    if (this.releasing) await this.releasing;
    if (this.locked && document.pointerLockElement === this.element) return;
    try {
      // A mouse aims best with raw counts; a touchpad needs the system's acceleration for its short strokes
      await this.requestLock({ unadjustedMovement: !this.touchpad });
    } catch {
      try {
        await this.requestLock();
      } catch {
        /* the pause overlay asks for another click */
      }
    }
    this.locked = document.pointerLockElement === this.element;
  }

  private async requestLock(options?: PointerLockOptions): Promise<void> {
    const request = this.element.requestPointerLock(options);
    if (request !== undefined) return request;
    // Older implementations return void. Enter play only after the browser
    // confirms the capture, or the cursor can disappear behind the menu.
    await new Promise<void>((resolve, reject) => {
      const listeners = new AbortController();
      const finish = (): void => {
        listeners.abort();
        if (document.pointerLockElement === this.element) resolve();
        else reject(new Error('Pointer lock declined'));
      };
      document.addEventListener('pointerlockchange', finish, { signal: listeners.signal });
      document.addEventListener('pointerlockerror', finish, { signal: listeners.signal });
    });
  }

  unlock(): void {
    this.locked = false;
    if (document.pointerLockElement !== this.element || this.releasing) return;
    this.releasing = new Promise((resolve) => {
      const released = (): void => {
        if (document.pointerLockElement === this.element) return;
        document.removeEventListener('pointerlockchange', released);
        this.releasing = null;
        resolve();
      };
      document.addEventListener('pointerlockchange', released);
    });
    document.exitPointerLock();
  }

  held(...codes: string[]): boolean {
    return codes.some((c) => this.down.has(c));
  }

  hit(...codes: string[]): boolean {
    return codes.some((c) => this.pressed.has(c));
  }

  /** For automated tests */
  set(code: string, value: boolean): void {
    if (value) {
      this.down.add(code);
      this.pressed.add(code);
    } else this.down.delete(code);
  }

  endFrame(): void {
    this.pressed.clear();
    this.dx = this.dy = this.wheel = 0;
  }

  reset(): void {
    this.down.clear();
    this.endFrame();
  }
}
