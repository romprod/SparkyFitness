import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

const KEY = 'sparky.pendingKitLink';
/** Long enough to sign in, by magic link included; short enough that an old scan does not jump. */
const KEEP_MS = 15 * 60 * 1000;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const KIT_PATH = new RegExp(`^/medications/kits/${UUID}(?:/labels)?$`, 'i');
const VIAL_QUERY = new RegExp(`^(?:\\?vial=${UUID})?$`, 'i');

/** Only a kit's own address is ever kept, so nothing else can be navigated to from storage. */
const isKitLink = (pathname: string, search: string) =>
  KIT_PATH.test(pathname) && VIAL_QUERY.test(search);

function remember(pathname: string, search: string) {
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({ pathname, search, at: Date.now() })
    );
  } catch {
    // Storage is off: sign-in lands on the home page.
  }
}

function take(): { pathname: string; search: string } | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    localStorage.removeItem(KEY);
    const { pathname, search, at } = JSON.parse(raw) as Record<string, unknown>;
    if (typeof pathname !== 'string' || typeof search !== 'string') return null;
    if (typeof at !== 'number' || Date.now() - at > KEEP_MS) return null;
    return isKitLink(pathname, search) ? { pathname, search } : null;
  } catch {
    return null;
  }
}

/**
 * Carries a kit's QR link across sign-in. Signed out on the kit's page, the address is kept
 * before the redirect to `/login`; every way of signing in comes back to the app's front page,
 * and from there the kit is opened. Local storage, because a magic link opens in another tab.
 */
export const useKitLinkAcrossSignIn = (signedIn: boolean, loading: boolean) => {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (loading) return;
    if (!signedIn) {
      if (isKitLink(pathname, search)) remember(pathname, search);
      return;
    }
    const link = take();
    if (link && (link.pathname !== pathname || link.search !== search))
      navigate(link, { replace: true });
  }, [signedIn, loading, pathname, search, navigate]);
};
