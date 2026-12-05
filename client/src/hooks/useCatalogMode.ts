import { trpc } from "@/lib/trpc";

/** One server-owned switch for every UI. Unknown mode cannot enable new catalog actions. */
export function useCatalogMode() {
  const query = trpc.system.catalogMode.useQuery(undefined, {
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  return { catalogEnabled: query.data?.catalogEnabled === true, isLoading: query.isLoading, error: query.error };
}
