/** Keyboard, mouse and pointer-lock state. Edge-triggered presses are consumed once per frame. */
export class Input {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  dx = 0;
  dy = 0;
  wheel = 0;
  locked = false;
  enabled = false;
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
      this.down.add(`Mouse${e.button}`);
      this.pressed.add(`Mouse${e.button}`);
    });
    addEventListener('mouseup', (e) => this.down.delete(`Mouse${e.button}`));
    addEventListener('contextmenu', (e) => this.enabled && e.preventDefault());
    addEventListener('mousemove', (e) => {
      if (!this.active) return;
      // Chrome occasionally reports a huge spurious delta after a lock change.
      if (Math.abs(e.movementX) > 600 || Math.abs(e.movementY) > 600) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    addEventListener('wheel', (e) => this.active && (this.wheel += Math.sign(e.deltaY)), { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.element;
      if (!this.locked) {
        this.down.clear();
        if (this.enabled) this.onLockLost?.();
      }
    });
  }

  get active(): boolean {
    return this.enabled && (this.locked || this.virtual);
  }

  async lock(): Promise<void> {
    if (this.virtual || this.locked) return;
    try {
      await (this.element.requestPointerLock({ unadjustedMovement: true }) as unknown as Promise<void>);
    } catch {
      try {
        await (this.element.requestPointerLock() as unknown as Promise<void>);
      } catch {
        /* the pause overlay asks for another click */
      }
    }
    this.locked = document.pointerLockElement === this.element;
  }

  unlock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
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
