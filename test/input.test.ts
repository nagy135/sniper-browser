import { afterEach, describe, expect, it, vi } from 'vitest';
import { Input } from '../src/core/input';

afterEach(() => vi.unstubAllGlobals());

function capture(requestPointerLock: (options?: PointerLockOptions) => void | Promise<void>) {
  const doc = Object.assign(new EventTarget(), { pointerLockElement: null as HTMLElement | null });
  const canvas = { requestPointerLock } as HTMLElement;
  vi.stubGlobal('document', doc);
  vi.stubGlobal('addEventListener', () => {});
  return {
    doc,
    input: new Input(canvas),
    grant: () => { doc.pointerLockElement = canvas; doc.dispatchEvent(new Event('pointerlockchange')); },
    deny: () => doc.dispatchEvent(new Event('pointerlockerror')),
  };
}

describe('taking control of the rifle', () => {
  it('waits for the browser to capture the pointer with the event-only API', async () => {
    const { input, grant } = capture(() => {});
    let done = false;
    const pending = input.lock().then(() => { done = true; });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(done).toBe(false);
    grant();
    await pending;
    expect(input.locked).toBe(true);
  });

  it('falls back to standard movement when raw mouse counts are unsupported', async () => {
    const request = vi.fn(async (options?: PointerLockOptions) => {
      if (options?.unadjustedMovement) throw new Error('Unsupported');
      grant();
    });
    const { input, grant } = capture(request);
    await input.lock();
    expect(input.locked).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('waits for a pending release before returning from a quick briefing', async () => {
    const request = vi.fn(async () => grant());
    const { input, doc, grant } = capture(request);
    Object.assign(doc, { exitPointerLock: vi.fn() });
    grant();
    input.unlock();
    const resume = input.lock();
    expect(input.locked).toBe(false);
    expect(request).not.toHaveBeenCalled();
    doc.pointerLockElement = null;
    doc.dispatchEvent(new Event('pointerlockchange'));
    await resume;
    expect(request).toHaveBeenCalledTimes(1);
    expect(input.locked).toBe(true);
  });

  it('keeps the rifle inactive when the browser refuses capture', async () => {
    const { input, deny } = capture(() => { queueMicrotask(() => deny()); });
    await input.lock();
    input.enabled = true;
    expect(input.active).toBe(false);
  });

  it('plays on without the pointer after Escape and takes it with the next click', async () => {
    let allow = false;
    const { input, grant, deny } = capture(() => { queueMicrotask(() => (allow ? grant() : deny())); });
    await input.lock();
    input.listen(true);
    expect([input.active, input.free]).toEqual([true, true]);
    allow = true;
    await input.capture(true);
    expect([input.active, input.free, input.locked]).toEqual([true, false, true]);
  });
});
