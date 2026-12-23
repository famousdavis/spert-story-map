// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useDarkMode } from '../../hooks/useDarkMode';
import { framePlace, mainClass } from '../../lib/framePlace';
import AppHeader from './AppHeader';
import AppNav from './AppNav';
import AppFooter from './AppFooter';
import AppSettingsModal from '../settings/AppSettingsModal';
import AppAnnouncer from './AppAnnouncer';
import ConnectAiNavProvider from '../ConnectAI/ConnectAiNavProvider';
import InvitationBanner from '../ui/InvitationBanner';
import AiTeardownBanner from '../ui/AiTeardownBanner';
import FirstRunBanner from '../ui/FirstRunBanner';
import LocalStorageCaution from '../ui/LocalStorageCaution';
import { CandidatesLine, MovedLineNotice, SignOutNotice } from '../account/AccountNotices';
import { RestoreTimeoutBody } from '../account/AccountBody';
import AccountDialog from '../account/AccountDialog';
import UploadDialog from '../account/UploadDialog';
import { useAuth } from '../../lib/AuthProvider';
import { notifyPath, setAccountNavigator } from '../../account/navigation';

/**
 * The SPERT® Suite app frame (FRAME26, contract `spert-suite-docs/suite/frame/FRAME-CONTRACT.md`, v0.57.0), one
 * layout route around every page: the skip link, the 56 px brand row, the 44 px navigation row, the app-wide notices,
 * `main` in the shared 1600 px column, the 69 px footer, and the app's Settings dialog. The geometry and colours are
 * the vendored `src/styles/spert-frame.css`'s; the elements carry its `data-sf` hooks, which the suite's live check,
 * frame-check, reads. Mounted once, so the notices below are too (as they were in `App.tsx` before).
 *
 * Each page renders its own heading row and body into `main`. A product's page keeps everything product-scoped
 * (`ProductLayout`): its name, Saved, its own notices, and its Connect AI session, whose button is in the navigation row
 * (`ConnectAiNavProvider` joins the two).
 *
 * The notices slot holds the app-wide notices in the account contract's order (ACCOUNT-CONTRACT §11.1, v0.62.0): the
 * invitation, the first-run banner, a Terms sign-out, a sign-out this page did not start, the local-storage caution,
 * the moved line, the upload candidates line (Products only); then the Connect AI teardown banner. Each hides itself,
 * and the slot takes no space when it holds no element (the stylesheet's `:not(:has(> *))`). A notice that belongs to
 * one page (Products' or a product's) sits below that page's heading row.
 *
 * The account (v0.62.0): the frame also holds the Account and upload dialogs, the restore timeout's body (§9.1: the
 * frame draws, only the body waits), and registers how the account goes to the Products page.
 *
 * The Map and Sizing run full bleed (X2) and have no footer (X5); inside a product the navigation row sticks (X3).
 *
 * `AppAnnouncer` is the app's own polite live region (v0.58.0): mounted once here, so a message sent just before a
 * route change (Load Sample's, which opens the Map) is still heard after it.
 */
function useAccountNavigator(pathname: string) {
  const navigate = useNavigate();
  const pathRef = useRef(pathname);
  useEffect(() => {
    pathRef.current = pathname;
    notifyPath(pathname);
  }, [pathname]);
  useEffect(() => {
    setAccountNavigator({ path: () => pathRef.current, home: () => { if (pathRef.current !== '/') navigate('/'); } });
    return () => setAccountNavigator(null);
  }, [navigate]);
}

export default function AppShell() {
  const { pathname } = useLocation();
  const [showSettings, setShowSettings] = useState(false);
  const { theme, toggleTheme } = useDarkMode();
  const { status, restoreTimedOut } = useAuth();
  useAccountNavigator(pathname);
  const openSettings = () => setShowSettings(true);
  return (
    <ConnectAiNavProvider>
      <div className="sf-app" data-sf="app">
        <a href="#main" className="sf-skip" data-sf="skip">Skip to main content</a>
        <AppHeader theme={theme} onToggleTheme={toggleTheme} />
        <AppNav onOpenSettings={openSettings} />
        <div className="sf-col sf-notices" data-sf="notices">
          <InvitationBanner />
          <FirstRunBanner />
          <SignOutNotice />
          <LocalStorageCaution />
          <MovedLineNotice />
          {pathname === '/' && <CandidatesLine />}
          <AiTeardownBanner />
        </div>
        <main id="main" className={mainClass(pathname)} data-sf="main">
          {status === 'restoring' && restoreTimedOut ? <RestoreTimeoutBody /> : <Outlet />}
        </main>
        {!framePlace(pathname).canvas && <AppFooter />}
        <AppSettingsModal open={showSettings} onClose={() => setShowSettings(false)} />
        <AccountDialog />
        <UploadDialog />
        <AppAnnouncer />
      </div>
    </ConnectAiNavProvider>
  );
}
