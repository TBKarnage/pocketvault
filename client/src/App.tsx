import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ApiError, api } from './api/client';
import { useAppStore } from './store/useAppStore';
import { LandingPage } from './pages/LandingPage';
import { LibraryPage } from './pages/LibraryPage';
import { PlayerPage } from './pages/PlayerPage';
import { ToastContainer } from './components/ToastContainer';
import { SpatialNavProvider } from './input/SpatialNavProvider';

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

  // Synchronously resolve non-PIN profile on reload / direct URL navigation so /play/:gameId doesn't bounce to /
  const resolvedProfile = (() => {
    if (!authData) return activeProfile;
    if (activeProfile && authData.profiles.some((p) => p.id === activeProfile.id)) {
      return authData.profiles.find((p) => p.id === activeProfile.id) ?? activeProfile;
    }
    if (activeProfileId) {
      const matched = authData.profiles.find((p) => p.id === activeProfileId);
      if (matched && !matched.hasPin) return matched;
    }
    if (authData.profiles.length === 1 && !authData.profiles[0].hasPin) {
      return authData.profiles[0];
    }
    return null;
  })();

  const loadingFallback = (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[#0b1120]">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
    </div>
  );

  return (
    <BrowserRouter>
      <SpatialNavProvider>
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
              isLoading ? (
                loadingFallback
              ) : authData && resolvedProfile ? (
                <LibraryPage authData={authData} profile={resolvedProfile} />
              ) : (
                <Navigate to="/" replace />
              )
            }
          />
          <Route
            path="/play/:gameId"
            element={
              isLoading ? (
                loadingFallback
              ) : authData && resolvedProfile ? (
                <PlayerPage authData={authData} profile={resolvedProfile} />
              ) : (
                <Navigate to="/" replace />
              )
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </SpatialNavProvider>
    </BrowserRouter>
  );
}
export default App;
