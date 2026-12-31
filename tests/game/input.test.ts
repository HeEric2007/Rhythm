import { beforeEach, describe, expect, it } from 'vitest';
import { eventTime, LaneInput } from '../../src/game/input.ts';

const fire = (target: EventTarget, type: string, props: object): Event => {
  const e = Object.assign(new Event(type, { cancelable: true }), props);
  target.dispatchEvent(e);
  return e;
};

describe('LaneInput', () => {
  let keys: EventTarget;
  let area: EventTarget & { style: { touchAction: string } };
  let log: string[];
  let input: LaneInput;

  beforeEach(() => {
    keys = new EventTarget();
    area = Object.assign(new EventTarget(), { style: { touchAction: '' } });
    log = [];
    input = new LaneInput({
      keys: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'],
      touchTarget: area as unknown as HTMLElement,
      keyTarget: keys,
      press: (lane) => void log.push(`+${lane}`),
      release: (lane) => void log.push(`-${lane}`),
    });
    input.setBounds(0, 0, 400, 800, 0, 100);
  });

  it('reports a press once, ignoring auto-repeat', () => {
    expect(fire(keys, 'keydown', { code: 'KeyF' }).defaultPrevented).toBe(true);
    expect(fire(keys, 'keydown', { code: 'KeyF', repeat: true }).defaultPrevented).toBe(true);
    fire(keys, 'keydown', { code: 'KeyF' });
    fire(keys, 'keyup', { code: 'KeyF' });
    expect(log).toEqual(['+1', '-1']);
  });

  it('leaves other keys and shortcuts alone', () => {
    expect(fire(keys, 'keydown', { code: 'KeyA' }).defaultPrevented).toBe(false);
    expect(fire(keys, 'keydown', { code: 'KeyD', metaKey: true }).defaultPrevented).toBe(false);
    fire(keys, 'keydown', { code: 'KeyD', ctrlKey: true });
    expect(log).toEqual([]);
  });

  it('allows a modifier as a lane key', () => {
    input.setKeys(['AltLeft', 'KeyF', 'KeyJ', 'KeyK']);
    fire(keys, 'keydown', { code: 'AltLeft', altKey: true });
    fire(keys, 'keydown', { code: 'KeyF', altKey: true });
    expect(log).toEqual(['+0', '+1']);
  });

  it('releases everything on blur and when Command swallows the keyup', () => {
    fire(keys, 'keydown', { code: 'KeyD' });
    fire(keys, 'keydown', { code: 'KeyK' });
    fire(keys, 'blur', {});
    expect(log).toEqual(['+0', '+3', '-0', '-3']);
    fire(keys, 'keydown', { code: 'KeyD' });
    fire(keys, 'keyup', { code: 'MetaLeft', key: 'Meta' });
    expect(log.slice(4)).toEqual(['+0', '-0']);
  });

  it('is inert while disabled', () => {
    input.enabled = false;
    expect(fire(keys, 'keydown', { code: 'KeyD' }).defaultPrevented).toBe(false);
    expect(log).toEqual([]);
  });

  it('splits the width into lanes and tracks several fingers per lane', () => {
    const touch = (pointerId: number, clientX: number, clientY = 600): void =>
      void fire(area, 'pointerdown', { pointerType: 'touch', pointerId, clientX, clientY });
    touch(1, 50);
    touch(2, 350);
    touch(3, 60);
    fire(keys, 'pointerup', { pointerId: 1 });
    expect(input.isDown(0)).toBe(true);
    fire(keys, 'pointercancel', { pointerId: 3 });
    fire(keys, 'pointerup', { pointerId: 2 });
    expect(log).toEqual(['+0', '+3', '+0', '-0', '-3']);
    touch(4, 50, 100);
    expect(log).toHaveLength(5);
  });

  it('restores the page on destroy', () => {
    expect(area.style.touchAction).toBe('none');
    input.destroy();
    expect(area.style.touchAction).toBe('');
    fire(keys, 'keydown', { code: 'KeyD' });
    expect(log).toEqual([]);
  });

  it('distrusts impossible timestamps', () => {
    const now = performance.now();
    expect(eventTime({ timeStamp: now - 5 } as Event)).toBe(now - 5);
    expect(eventTime({ timeStamp: now + 1e6 } as Event)).toBeLessThan(now + 1000);
  });
});
