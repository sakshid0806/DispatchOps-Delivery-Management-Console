import { onAuthStateChanged } from 'firebase/auth';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { apiClient, configureApiAuth } from '../api/client.ts';
import { firebaseAuth, signInWithGoogle, signOutFirebase } from '../lib/firebase.ts';
import type { AuthUser } from '../types/domain.ts';

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  loading: boolean;
  loginWithCredentials: (email: string, password: string) => Promise<AuthUser>;
  registerAccount: (params: {
    name: string;
    email: string;
    password: string;
    role: 'admin' | 'rider';
  }) => Promise<AuthUser>;
  loginWithGoogle: () => Promise<AuthUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  // Keep JWT strictly in React memory (never localStorage/sessionStorage)
  const [jwtToken, setJwtToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const jwtRef = useRef<string | null>(null);
  jwtRef.current = jwtToken;

  const logout = useCallback(async () => {
    setJwtToken(null);
    jwtRef.current = null;
    setUser(null);
    if (firebaseAuth.currentUser) {
      await signOutFirebase().catch(() => undefined);
    }
  }, []);

  const getToken = useCallback(async (): Promise<string | null> => {
    if (jwtRef.current) {
      return jwtRef.current;
    }
    const fbUser = firebaseAuth.currentUser;
    if (fbUser) {
      return fbUser.getIdToken();
    }
    return null;
  }, []);

  useEffect(() => {
    configureApiAuth(getToken, () => {
      void logout();
    });
  }, [getToken, logout]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(firebaseAuth, async (fbUser) => {
      if (jwtRef.current) {
        setLoading(false);
        return;
      }

      if (fbUser) {
        try {
          const idToken = await fbUser.getIdToken();
          const res = await apiClient.get<{ user: AuthUser }>('/me', {
            headers: { Authorization: `Bearer ${idToken}` },
          });
          setUser(res.data.user);
        } catch {
          setUser(null);
        }
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const loginWithCredentials = useCallback(async (email: string, password: string) => {
    if (firebaseAuth.currentUser) {
      await signOutFirebase().catch(() => undefined);
    }
    const res = await apiClient.post<{ token: string; user: AuthUser }>('/auth/login', {
      email,
      password,
    });
    jwtRef.current = res.data.token;
    setJwtToken(res.data.token);
    setUser(res.data.user);
    return res.data.user;
  }, []);

  const registerAccount = useCallback(
    async (params: {
      name: string;
      email: string;
      password: string;
      role: 'admin' | 'rider';
    }) => {
      if (firebaseAuth.currentUser) {
        await signOutFirebase().catch(() => undefined);
      }
      const res = await apiClient.post<{ token: string; user: AuthUser }>(
        '/auth/register',
        params,
      );
      jwtRef.current = res.data.token;
      setJwtToken(res.data.token);
      setUser(res.data.user);
      return res.data.user;
    },
    [],
  );

  const loginWithGoogle = useCallback(async () => {
    setJwtToken(null);
    jwtRef.current = null;
    const cred = await signInWithGoogle();
    const idToken = await cred.user.getIdToken();
    const res = await apiClient.get<{ user: AuthUser }>('/me', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    setUser(res.data.user);
    return res.data.user;
  }, []);

  const activeToken = jwtToken;

  return (
    <AuthContext.Provider
      value={{
        user,
        token: activeToken,
        loading,
        loginWithCredentials,
        registerAccount,
        loginWithGoogle,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
