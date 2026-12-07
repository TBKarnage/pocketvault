import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ApiError, api } from './api/client';
import { useAppStore } from './store/useAppStore';
import { LandingPage } from './pages/LandingPage';
import { LibraryPage } from './pages/LibraryPage';
import { PlayerPage } from './pages/PlayerPage';
import { LinkCablePage } from './pages/LinkCablePage';
import { ToastContainer } from './components/ToastContainer';

export function App() {
  const activeProfileId = useAppStore((s) => s.activeProfileId);
  const activeProfile = useAppStore((s) => s.activeProfile);
  const setActiveProfile = useAppStore((s) => s.setActiveProfile);

  const { data: authData, error, isLoading } = useQuery({
    queryKey: ['authMe'],
    queryFn: api.getAuthMe,
    retry: (count, err) => {
      if (err instanceof ApiError && err.status === 401) return false;
      return count < 1;
    },
  });

  // Rehydrate & keep activeProfile synced with server profiles; auto-select if user has only 1 profile
  useEffect(() => {
    if (!authData) return;

    if (activeProfileId) {
      const matched = authData.profiles.find((p) => p.id === activeProfileId);
      if (matched) {
        // Don't silently auto-unlock PIN profiles after a full reload unless already unlocked in memory
        if (!matched.hasPin || activeProfile?.id === matched.id) {
          if (
            !activeProfile ||
            activeProfile.id !== matched.id ||
            activeProfile.displayName !== matched.displayName ||
            activeProfile.avatarKey !== matched.avatarKey ||
            activeProfile.accentColor !== matched.accentColor ||
            activeProfile.profileRole !== matched.profileRole ||
            activeProfile.isKidLocked !== matched.isKidLocked ||
            activeProfile.allowCheatsWhenLocked !== matched.allowCheatsWhenLocked ||
            activeProfile.hasPin !== matched.hasPin ||
            activeProfile.storageMode !== matched.storageMode
          ) {
            setActiveProfile(matched);
          }
          return;
        }
        setActiveProfile(null);
        return;
      }
      setActiveProfile(null);
    }

    // Seamless first-login: if user only has 1 profile (and no PIN), auto-select it
    if (authData.profiles.length === 1 && !authData.profiles[0].hasPin) {
      setActiveProfile(authData.profiles[0]);
    }
  }, [activeProfile, activeProfileId, authData, setActiveProfile]);

  const authErrorStatus = error instanceof ApiError ? error.status : undefined;

  return (
    <BrowserRouter>
      <ToastContainer />
      <Routes>
        <Route
          path="/"
          element={
            <LandingPage
              authData={authData}
              authErrorStatus={authErrorStatus}
              isLoading={isLoading}
            />
          }
        />
        <Route
          path="/library"
          element={
            authData && activeProfile ? (
              <LibraryPage authData={authData} profile={activeProfile} />
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
        <Route
          path="/play/:gameId"
          element={
            authData && activeProfile ? (
              <PlayerPage authData={authData} profile={activeProfile} />
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
        <Route
          path="/link"
          element={
            authData && activeProfile ? (
              <LinkCablePage authData={authData} profile={activeProfile} />
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
export default App;
