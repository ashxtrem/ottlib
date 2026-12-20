import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { coreRows, rowQuery } from './useHomeRows';
import { api } from './apiClient';

vi.mock('./apiClient', () => ({ api: vi.fn() }));

describe('Home row requests', () => {
  it('publishes recent titles while a shelf is still pending and retains them after a refresh error', async () => {
    const client = new QueryClient();
    const recent = rowQuery(coreRows[1]);
    const shelf = rowQuery({ key: 'shelf-4', title: 'Weekend', load: () => new Promise(() => {}) });
    const pending = client.fetchQuery(shelf).catch(() => undefined);
    vi.mocked(api).mockResolvedValueOnce({ items: [{ id: 8 }] });
    await expect(client.fetchQuery(recent)).resolves.toEqual([{ id: 8 }]);
    expect(client.getQueryState(shelf.queryKey)?.fetchStatus).toBe('fetching');
    vi.mocked(api).mockRejectedValueOnce(new Error('Offline'));
    await expect(client.fetchQuery(recent)).rejects.toThrow('Offline');
    expect(client.getQueryData(recent.queryKey)).toEqual([{ id: 8 }]);
    await client.cancelQueries();
    await pending;
    client.clear();
  });
});
