import { useContext, type ReactNode } from "react";
import {
  QueryClient,
  QueryClientContext,
  QueryClientProvider,
} from "@tanstack/react-query";

export function createAdminQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: 1,
        refetchOnWindowFocus: false,
      },
    },
  });
}

export const adminQueryClient = createAdminQueryClient();

/**
 * Ensures any tree (app root or isolated unit-test mount) has a QueryClient
 * without overriding a caller-supplied test QueryClientProvider.
 */
export function EnsureAdminQueryClient({ children }: { children: ReactNode }) {
  const existing = useContext(QueryClientContext);
  if (existing) return <>{children}</>;
  return (
    <QueryClientProvider client={adminQueryClient}>
      {children}
    </QueryClientProvider>
  );
}
