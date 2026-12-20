import type { QueryClient } from '@tanstack/react-query';

export function refreshProgress(client:QueryClient,refetchType:'active'|'none'='active') {
  for(const key of ['catalog','home-rows','movies','movie','movie-next','shelf']) {
    void client.invalidateQueries({queryKey:[key],refetchType});
  }
}
