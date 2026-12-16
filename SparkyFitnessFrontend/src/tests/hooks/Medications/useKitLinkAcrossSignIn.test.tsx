import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useKitLinkAcrossSignIn } from '@/hooks/Medications/useKitLinkAcrossSignIn';

const kitPath = '/medications/kits/00000000-0000-4000-a000-0000000000b1';
const vial = '?vial=00000000-0000-4000-a000-0000000000e1';

const at = (entry: string, signedIn: boolean, loading = false) =>
  renderHook(
    () => {
      useKitLinkAcrossSignIn(signedIn, loading);
      return useLocation();
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <MemoryRouter initialEntries={[entry]}>{children}</MemoryRouter>
      ),
    }
  );

beforeEach(() => localStorage.clear());

describe('useKitLinkAcrossSignIn', () => {
  it('opens a scanned vial’s kit after sign-in lands on the front page', () => {
    at(kitPath + vial, false).unmount();
    const { result } = at('/', true);
    expect(result.current.pathname).toBe(kitPath);
    expect(result.current.search).toBe(vial);
  });

  it('uses the kept link once', () => {
    at(kitPath, false).unmount();
    at('/', true).unmount();
    expect(at('/', true).result.current.pathname).toBe('/');
  });

  it('keeps nothing for other pages, or while the session is still loading', () => {
    at('/diary', false).unmount();
    at(kitPath, false, true).unmount();
    expect(at('/', true).result.current.pathname).toBe('/');
  });

  it('forgets a scan older than fifteen minutes', () => {
    jest.useFakeTimers();
    at(kitPath, false).unmount();
    act(() => {
      jest.advanceTimersByTime(16 * 60 * 1000);
    });
    expect(at('/', true).result.current.pathname).toBe('/');
    jest.useRealTimers();
  });

  it('never navigates to anything but a kit', () => {
    localStorage.setItem(
      'sparky.pendingKitLink',
      JSON.stringify({ pathname: '/admin', search: '', at: Date.now() })
    );
    expect(at('/', true).result.current.pathname).toBe('/');
  });
});
