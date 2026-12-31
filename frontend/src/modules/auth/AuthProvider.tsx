import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AuthUser, LoginInput, z } from '@ims/shared';
import { authUserResponseSchema } from '@ims/shared';
import { ApiRequestError, apiRequest, type ApiRequestOptions } from '../../lib/api';
import { currentUser, login, logout, refresh } from './api/auth';
import { AuthContext, type AuthStatus } from './auth-context';
import { ExperienceContext } from '../../components/experience-context';

function authorityKey(user: AuthUser) {
  return JSON.stringify([
    user.id,
    user.roles.map((role) => role.id).sort(),
    [...user.permissions].sort(),
  ]);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<{ status: AuthStatus; user: AuthUser | null }>({
    status: 'checking',
    user: null,
  });
  const accessToken = useRef<string | null>(null);
  const sessionVersion = useRef(0);
  const refreshInFlight = useRef<Promise<boolean> | null>(null);
  const bootstrapStarted = useRef(false);

  const [accessRevision, setAccessRevision] = useState(0);
  const [advanced, select] = useState(false);
  const eligible = session.user?.advancedExperience === true;
  const experience = useMemo(
    () => (eligible ? { advanced, select } : { advanced: false }),
    [advanced, eligible],
  );
  const authority = useRef<string | null>(null);
  const applyUser = useCallback(
    (user: AuthUser) => {
      const key = authorityKey(user);
      if (user.advancedExperience !== true || authority.current !== key) select(false);
      if (authority.current !== null && authority.current !== key) {
        sessionVersion.current += 1;
        queryClient.clear();
        setAccessRevision((value) => value + 1);
      }
      authority.current = key;
      setSession({ status: 'authenticated', user });
    },
    [queryClient],
  );

  const clearSession = useCallback(() => {
    sessionVersion.current += 1;
    accessToken.current = null;
    authority.current = null;
    select(false);
    queryClient.clear();
    setSession({ status: 'anonymous', user: null });
  }, [queryClient]);

  const refreshSession = useCallback((): Promise<boolean> => {
    if (refreshInFlight.current) return refreshInFlight.current;
    const version = sessionVersion.current;
    const pending = (async () => {
      try {
        const response = await refresh();
        const user = await currentUser(response.data.accessToken);
        if (version !== sessionVersion.current) return false;
        accessToken.current = response.data.accessToken;
        applyUser(user);
        return true;
      } catch {
        if (version === sessionVersion.current) clearSession();
        return false;
      }
    })();
    refreshInFlight.current = pending;
    void pending.then(() => {
      if (refreshInFlight.current === pending) refreshInFlight.current = null;
    });
    return pending;
  }, [clearSession, applyUser]);

  useEffect(() => {
    // StrictMode replays effects; the same provider instance must rotate the cookie only once.
    if (bootstrapStarted.current) return;
    bootstrapStarted.current = true;
    void refreshSession();
  }, [refreshSession]);

  const signIn = useCallback(
    async (input: LoginInput) => {
      const version = ++sessionVersion.current;
      const response = await login(input);
      const user = await currentUser(response.data.accessToken);
      if (version !== sessionVersion.current) return;
      accessToken.current = response.data.accessToken;
      select(false);
      applyUser(user);
    },
    [applyUser],
  );

  const signOut = useCallback(async () => {
    await logout();
    clearSession();
  }, [clearSession]);

  const authorizedRequest = useCallback(
    async <T extends z.ZodType>(
      path: string,
      schema: T,
      options: Omit<ApiRequestOptions, 'accessToken'> = {},
    ): Promise<z.infer<T>> => {
      if (!accessToken.current && !(await refreshSession())) {
        throw new ApiRequestError(401, 'UNAUTHENTICATED', 'Please sign in to continue');
      }
      const version = sessionVersion.current;
      const verify = () => {
        if (version !== sessionVersion.current)
          throw new ApiRequestError(403, 'FORBIDDEN', 'Access changed. Reload the page.');
      };
      const token = accessToken.current;
      if (!token) throw new ApiRequestError(401, 'UNAUTHENTICATED', 'Please sign in to continue');
      try {
        const response = await apiRequest(path, schema, { ...options, accessToken: token });
        verify();
        return response;
      } catch (error) {
        if (!(error instanceof ApiRequestError) || error.status !== 401) throw error;
        // A parallel request may already have refreshed the shared access token.
        verify();
        if (accessToken.current === token && !(await refreshSession())) throw error;
        verify();
        const nextToken = accessToken.current;
        if (!nextToken) throw error;
        try {
          const response = await apiRequest(path, schema, { ...options, accessToken: nextToken });
          verify();
          return response;
        } catch (retryError) {
          if (
            version === sessionVersion.current &&
            retryError instanceof ApiRequestError &&
            retryError.status === 401
          )
            clearSession();
          throw retryError;
        }
      }
    },
    [clearSession, refreshSession],
  );

  const reloadUser = useCallback(async () => {
    const response = await authorizedRequest('/auth/me', authUserResponseSchema);
    applyUser(response.data);
  }, [authorizedRequest, applyUser]);

  const value = useMemo(
    () => ({
      status: session.status,
      user: session.user,
      login: signIn,
      logout: signOut,
      reloadUser,
      authorizedRequest,
    }),
    [session, signIn, signOut, reloadUser, authorizedRequest],
  );

  // A change of identity or grants must also discard component-local snapshots.
  return (
    <AuthContext.Provider key={accessRevision} value={value}>
      <ExperienceContext.Provider value={experience}>{children}</ExperienceContext.Provider>
    </AuthContext.Provider>
  );
}
