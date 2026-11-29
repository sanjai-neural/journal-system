import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type {
  AuthResponseData,
  AuthState,
  AuthSyncMessage,
  LoginDto,
  RegisterAuthorDto,
  UserDto,
  UserRole,
} from '@journal/shared-types';
import {
  getAccessToken,
  getSessionGeneration,
  setAccessToken,
  setRefreshTokenHandler,
  setStepUpHandler,
} from '../services/api-client.js';
import { AuthService } from '../services/auth.service.js';
import { tabSyncService } from '../services/tab-sync.service.js';
import { StepUpModal } from '../components/auth/StepUpModal.js';

interface AuthContextValue {
  authState: AuthState;
  user: UserDto | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isEmailVerified: boolean;
  role: UserRole | null;
  login: (dto: LoginDto) => Promise<void>;
  /** Establishes the session from the result of the administrator's second step. */
  completeAdminSignIn: (session: AuthResponseData) => void;
  register: (dto: RegisterAuthorDto) => Promise<void>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  resendVerification: (email: string) => Promise<void>;
  clearSession: () => void;
  refreshSession: () => Promise<void>;
  /** Re-reads the signed-in user from the API (e.g. after e-mail verification changed server state). */
  reloadUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

/** What the session logic needs to know about a failure, read without trusting the thrown value's type. */
function failureInfo(err: unknown): { status?: number; code?: string; message: string } {
  if (err instanceof Error) {
    const meta = err as Error & { status?: number; code?: string };
    return { status: meta.status, code: meta.code, message: err.message };
  }
  return { message: '' };
}

/**
 * Silent session restoration must run exactly ONCE per page load. Refresh tokens rotate, so a second concurrent
 * refresh presenting the same cookie is (correctly) treated as token replay and revokes the whole session family
 * — which logged users out on every reload. React.StrictMode double-invokes mount effects in development and several
 * tabs can load at once, so the bootstrap refresh is single-flighted in this tab and serialised across tabs with the
 * same Web Lock used for every other session mutation.
 */
let bootstrapInFlight: Promise<AuthResponseData> | null = null;

export function restoreSession(): Promise<AuthResponseData> {
  if (!bootstrapInFlight) {
    const run = () => AuthService.refresh();
    const attempt = tabSyncService.supportsWebLocks()
      ? tabSyncService.executeWithSessionLock(run)
      : run();
    bootstrapInFlight = attempt.finally(() => {
      bootstrapInFlight = null;
    });
  }
  return bootstrapInFlight;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [authState, setAuthState] = useState<AuthState>('INITIALIZING');
  const [user, setUser] = useState<UserDto | null>(null);
  const isRefreshingRef = useRef(false);
  // Set once any flow (login / register / bootstrap) has settled the session, so a late bootstrap
  // result can never overwrite a newer authentication outcome.
  const sessionSettledRef = useRef(false);

  // Clear session state in memory
  const clearSession = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setAuthState('UNAUTHENTICATED');
  }, []);

  // Coordinated Token Refresh Logic (under Web Locks & B-3 Recovery Protocol)
  const performTokenRefresh = useCallback(async (): Promise<string | null> => {
    if (isRefreshingRef.current) {
      // Return existing token if available
      return getAccessToken();
    }

    if (!tabSyncService.supportsWebLocks()) {
      // TC-01: Reauthentication Mandate: disable automatic background refresh in unsupported browsers
      setAuthState('SESSION_EXPIRED');
      setAccessToken(null);
      return null;
    }

    isRefreshingRef.current = true;
    setAuthState('REFRESHING');

    try {
      const token = await tabSyncService.executeWithSessionLock(async () => {
        // Preimage R and proof hash for B-3 recovery window
        const preimageR = AuthService.generateRecoveryPreimage();
        const recoveryProofHash = await AuthService.computeRecoveryProofHash(preimageR);

        try {
          const res = await AuthService.refresh(recoveryProofHash);
          setAccessToken(res.accessToken);
          setUser(res.user);
          setAuthState('AUTHENTICATED');

          tabSyncService.broadcast({
            type: 'REFRESH_SUCCESS',
            generationId: getSessionGeneration(),
            timestamp: Date.now(),
          });

          return res.accessToken;
        } catch (refreshErr: unknown) {
          const refreshFailure = failureInfo(refreshErr);
          // If network failure or uncertain outcome, attempt B-3 cookie-free recovery
          if (
            refreshFailure.status === 0 ||
            refreshFailure.message.includes('network') ||
            refreshFailure.message.includes('Failed to fetch')
          ) {
            try {
              const recoveryRes = await AuthService.refreshRecovery(preimageR);
              setAccessToken(recoveryRes.accessToken);
              setUser(recoveryRes.user);
              setAuthState('AUTHENTICATED');

              // Reconcile cookie asynchronously in background
              AuthService.reconcileCookie(recoveryRes.reconciliationToken).catch((err) => {
                console.warn('Cookie reconciliation deferred:', err);
              });

              return recoveryRes.accessToken;
            } catch (recoveryErr: unknown) {
              if (failureInfo(recoveryErr).code === 'TOKEN_REPLAY_DETECTED') {
                clearSession();
                tabSyncService.broadcast({
                  type: 'REFRESH_FAILURE',
                  reason: 'TOKEN_REPLAY_DETECTED',
                  timestamp: Date.now(),
                });
                return null;
              }
              setAuthState('SESSION_UNCERTAIN');
              return null;
            }
          }

          if (refreshFailure.code === 'TOKEN_REPLAY_DETECTED' || refreshFailure.status === 401) {
            clearSession();
            tabSyncService.broadcast({
              type: 'REFRESH_FAILURE',
              reason: refreshFailure.code || 'UNAUTHORIZED',
              timestamp: Date.now(),
            });
            return null;
          }

          if (refreshFailure.code === 'ACCOUNT_DISABLED') {
            setAuthState('ACCOUNT_DISABLED');
            setAccessToken(null);
            return null;
          }

          throw refreshErr;
        }
      });

      return token;
    } catch (err: unknown) {
      if (failureInfo(err).message === 'UNSUPPORTED_BROWSER_LOCKS') {
        setAuthState('SESSION_EXPIRED');
        return null;
      }
      clearSession();
      return null;
    } finally {
      isRefreshingRef.current = false;
    }
  }, [clearSession]);

  // Hook refresh handler into api-client for transparent 401 retry
  useEffect(() => {
    setRefreshTokenHandler(performTokenRefresh);
    return () => {
      setRefreshTokenHandler(null);
    };
  }, [performTokenRefresh]);

  // Hook the step-up prompt into api-client for transparent 403 STEP_UP_REQUIRED retry. The handler opens
  // the modal and returns a promise the modal itself resolves (verified) or rejects (cancelled / Escape).
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const stepUpResolveRef = useRef<((verified: boolean) => void) | null>(null);

  const promptStepUp = useCallback((): Promise<boolean> => {
    setStepUpOpen(true);
    return new Promise<boolean>((resolve) => {
      stepUpResolveRef.current = resolve;
    });
  }, []);

  const resolveStepUp = useCallback((verified: boolean) => {
    setStepUpOpen(false);
    stepUpResolveRef.current?.(verified);
    stepUpResolveRef.current = null;
  }, []);

  useEffect(() => {
    setStepUpHandler(promptStepUp);
    return () => {
      setStepUpHandler(null);
    };
  }, [promptStepUp]);

  // Listen for sync events from peer tabs
  useEffect(() => {
    const unsubscribe = tabSyncService.subscribe((msg: AuthSyncMessage) => {
      switch (msg.type) {
        case 'REFRESH_SUCCESS':
          // Another tab refreshed successfully; update local profile silently
          AuthService.getMe()
            .then((freshUser) => {
              setUser(freshUser);
              setAuthState('AUTHENTICATED');
            })
            .catch(() => {
              // Ignore failure if background fetch dropped
            });
          break;

        case 'REFRESH_FAILURE':
          clearSession();
          setAuthState('SESSION_EXPIRED');
          break;

        case 'USER_LOGOUT':
        case 'USER_LOGOUT_ALL':
          clearSession();
          break;
      }
    });

    return () => {
      unsubscribe();
    };
  }, [clearSession]);

  // Initial Bootstrap on mount
  useEffect(() => {
    let isMounted = true;

    async function bootstrap() {
      try {
        // Attempt silent refresh using ambient HttpOnly cookie (single-flight + cross-tab lock)
        const res = await restoreSession();
        if (isMounted && !sessionSettledRef.current) {
          sessionSettledRef.current = true;
          setAccessToken(res.accessToken);
          setUser(res.user);
          setAuthState('AUTHENTICATED');
        }
      } catch (err: unknown) {
        if (isMounted && !sessionSettledRef.current) {
          sessionSettledRef.current = true;
          if (failureInfo(err).code === 'ACCOUNT_DISABLED') {
            setAuthState('ACCOUNT_DISABLED');
          } else {
            setAuthState('UNAUTHENTICATED');
          }
        }
      }
    }

    bootstrap();

    return () => {
      isMounted = false;
    };
  }, []);

  const login = useCallback(async (dto: LoginDto): Promise<void> => {
    const res = await AuthService.login(dto);
    sessionSettledRef.current = true;
    setAccessToken(res.accessToken);
    setUser(res.user);
    setAuthState('AUTHENTICATED');
  }, []);

  const completeAdminSignIn = useCallback((session: AuthResponseData): void => {
    sessionSettledRef.current = true;
    setAccessToken(session.accessToken);
    setUser(session.user);
    setAuthState('AUTHENTICATED');
  }, []);

  const register = useCallback(async (dto: RegisterAuthorDto): Promise<void> => {
    // Registration only creates the (unverified) author account — the API issues no session for it.
    // Sign the new author in immediately; e-mail verification is required for submission, not for login.
    await AuthService.register(dto);
    const res = await AuthService.login({
      email: dto.email,
      password: dto.password,
      portal: 'AUTHOR',
    });
    sessionSettledRef.current = true;
    setAccessToken(res.accessToken);
    setUser(res.user);
    setAuthState('AUTHENTICATED');
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    setAuthState('LOGOUT_PENDING');
    try {
      await AuthService.logout();
    } catch (err) {
      console.warn('Server logout failed or timed out:', err);
    } finally {
      clearSession();
      tabSyncService.broadcast({
        type: 'USER_LOGOUT',
        timestamp: Date.now(),
      });
    }
  }, [clearSession]);

  const logoutAll = useCallback(async (): Promise<void> => {
    setAuthState('LOGOUT_PENDING');
    try {
      await AuthService.logoutAll();
    } catch (err) {
      console.warn('Server logout-all failed or timed out:', err);
    } finally {
      clearSession();
      tabSyncService.broadcast({
        type: 'USER_LOGOUT_ALL',
        timestamp: Date.now(),
      });
    }
  }, [clearSession]);

  const resendVerification = useCallback(async (email: string): Promise<void> => {
    await AuthService.resendVerification({ email });
  }, []);

  const refreshSession = useCallback(async (): Promise<void> => {
    await performTokenRefresh();
  }, [performTokenRefresh]);

  const reloadUser = useCallback(async (): Promise<void> => {
    if (!getAccessToken()) return;
    const fresh = await AuthService.getMe();
    setUser(fresh);
  }, []);

  const value: AuthContextValue = {
    authState,
    user,
    isAuthenticated: authState === 'AUTHENTICATED' && !!user,
    isLoading:
      authState === 'INITIALIZING' || authState === 'REFRESHING' || authState === 'LOGOUT_PENDING',
    isEmailVerified: !!user?.isEmailVerified,
    role: user?.role || null,
    login,
    completeAdminSignIn,
    register,
    logout,
    logoutAll,
    resendVerification,
    clearSession,
    refreshSession,
    reloadUser,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
      <StepUpModal
        open={stepUpOpen}
        onVerified={() => resolveStepUp(true)}
        onCancel={() => resolveStepUp(false)}
      />
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
