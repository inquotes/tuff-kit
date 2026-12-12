/** Pointer lock owns the mouse only while flying. Losing focus always returns to orbit. */

import type { Viewer } from '../scene/index.ts';
import type { Elements } from './dom.ts';

const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight']);
const DEGREES_PER_PIXEL = 0.12;

export class FlightControls {
  private requested = false;
  private readonly held = new Set<string>();
  private speed = 8;

  constructor(
    private readonly viewer: Viewer,
    private readonly el: Elements,
    private readonly actions: { enterPerspective(): void; failed(): void },
  ) {
    const { canvas, flyButton } = el;
    flyButton.addEventListener('click', () => this.toggle());
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement !== canvas || !this.requested) {
        this.stop();
        return;
      }
      this.actions.enterPerspective();
      this.viewer.setFlying(true);
      flyButton.setAttribute('aria-pressed', 'true');
      el.flight.hidden = false;
      this.updateMotion();
    });
    canvas.addEventListener('mousemove', (event) => {
      if (this.viewer.flying) this.viewer.lookAround(event.movementX * DEGREES_PER_PIXEL, event.movementY * DEGREES_PER_PIXEL);
    });
    canvas.addEventListener('wheel', (event) => {
      if (!this.viewer.flying) return;
      event.preventDefault();
      const ticks = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY / 100 : Math.sign(event.deltaY);
      this.speed = Math.max(0.5, Math.min(128, this.speed * 2 ** (-ticks / 3)));
      this.updateMotion();
    }, { passive: false });
    window.addEventListener('keyup', (event) => {
      if (this.held.delete(event.code)) this.updateMotion();
    });
    canvas.addEventListener('blur', () => this.stop());
    window.addEventListener('blur', () => this.stop());
  }

  toggle(): void {
    if (this.requested) return this.stop();
    if (this.el.flyButton.disabled || this.viewer.hidden) return;
    this.requested = true;
    this.el.canvas.focus();
    void this.el.canvas.requestPointerLock().catch(() => {
      if (!this.requested) return;
      this.stop();
      this.actions.failed();
    });
  }

  stop(): void {
    if (document.pointerLockElement === this.el.canvas) document.exitPointerLock();
    if (!this.requested) return;
    this.requested = false;
    this.held.clear();
    this.viewer.setFlying(false);
    this.el.flyButton.setAttribute('aria-pressed', 'false');
    this.el.flight.hidden = true;
  }

  keyDown(event: KeyboardEvent): boolean {
    if (!this.requested) return false;
    if (event.key === 'Escape' || event.key === 'Tab') {
      this.stop();
      return event.key === 'Escape';
    }
    if (!MOVE_KEYS.has(event.code) || event.ctrlKey || event.metaKey || event.altKey) return false;
    this.held.add(event.code);
    if (!event.repeat) this.updateMotion();
    return true;
  }

  private updateMotion(): void {
    const held = (code: string) => Number(this.held.has(code));
    this.viewer.setFlightMotion({
      forward: held('KeyW') - held('KeyS'),
      right: held('KeyD') - held('KeyA'),
      up: held('Space') - (held('ShiftLeft') || held('ShiftRight')),
      speed: this.speed,
    });
    this.el.flightSpeed.textContent = `${Number(this.speed.toFixed(1))} blocks/s`;
  }
}
