import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { get, getToken, post, setToken, setUnauthorizedHandler } from "./api";

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [me, setMe] = useState(null);
  const [loading, setLoading] = useState(!!getToken());

  const logout = useCallback(() => {
    setToken(null);
    setMe(null);
  }, []);

  const refresh = useCallback(async () => {
    if (!getToken()) return setLoading(false);
    try {
      setMe(await get("/auth/me"));
    } catch {
      logout();
    } finally {
      setLoading(false);
    }
  }, [logout]);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    refresh();
  }, [refresh, logout]);

  const login = async (email, password, remember = true) => {
    const r = await post("/auth/login", { email, password }, { auth: false });
    setToken(r.token, remember);
    setMe(r.me);
    return r.me;
  };
  const signup = async (body) => {
    const r = await post("/auth/signup", body, { auth: false });
    setToken(r.token);
    setMe(r.me);
    return r.me;
  };
  const can = (p) => !!me?.permissions?.includes(p);
  const canAny = (...ps) => ps.some(can);

  return <AuthCtx.Provider value={{ me, loading, login, signup, logout, refresh, can, canAny }}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);
