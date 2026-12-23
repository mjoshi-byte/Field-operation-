import { createContext, useCallback, useContext, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useGetMe, type User } from "@workspace/api-client-react";

const BASE = import.meta.env.BASE_URL;

type Ctx = {
  userId: number;
  user?: User;
  isLoading: boolean;
  signOut: () => void;
};

const SessionCtx = createContext<Ctx | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const me = useGetMe({ query: { staleTime: 60_000, retry: 1 } });
  const user = me.data?.user ?? undefined;
  const qc = useQueryClient();
  const signOut = useCallback(() => {
    qc.clear();
    window.location.href = `${BASE}api/logout?returnTo=${encodeURIComponent(BASE)}`;
  }, [qc]);
  return (
    <SessionCtx.Provider value={{ userId: user?.id ?? 0, user, isLoading: me.isLoading, signOut }}>
      {children}
    </SessionCtx.Provider>
  );
}

export function useSession() {
  const c = useContext(SessionCtx);
  if (!c) throw new Error("SessionProvider missing");
  return c;
}

export function useRefreshAll() {
  const qc = useQueryClient();
  return useCallback(() => qc.invalidateQueries(), [qc]);
}
