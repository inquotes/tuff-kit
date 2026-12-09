import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: {}, Notification: {} }));
const { updateSkipReason } = await import('./update.ts');

const packagedLinux = { isPackaged: true, platform: 'linux' as const, vars: { APPIMAGE: '/apps/tuff-kit-viewer.AppImage' } };

describe('updateSkipReason', () => {
  it('runs in a packaged AppImage', () => {
    expect(updateSkipReason({ headless: false }, packagedLinux)).toBeUndefined();
  });
  it('runs in a packaged Windows install', () => {
    expect(updateSkipReason({ headless: false }, { isPackaged: true, platform: 'win32', vars: {} })).toBeUndefined();
  });
  it('stays off in development', () => {
    expect(updateSkipReason({ headless: false }, { ...packagedLinux, isPackaged: false })).toBe('not packaged');
  });
  it('stays off in screenshot mode', () => {
    expect(updateSkipReason({ headless: true }, packagedLinux)).toBe('screenshot mode');
  });
  it('can be switched off', () => {
    expect(updateSkipReason({ headless: false }, { ...packagedLinux, vars: { ...packagedLinux.vars, TUFFKIT_NO_UPDATE: '1' } })).toBeDefined();
  });
  it('stays off for an unpacked Linux build', () => {
    expect(updateSkipReason({ headless: false }, { ...packagedLinux, vars: {} })).toBe('not running as an AppImage');
  });
});
