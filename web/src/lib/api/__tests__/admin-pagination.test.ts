import { ApiClient } from '../client';
import '../admin';
import { serverApiBase } from '../api-base';

describe('admin collections', () => {
  it.each([
    ['getAdminPlans', 'plans'],
    ['getAdminPromotions', 'promotions'],
    ['getAnnouncements', 'announcements'],
    ['getSystemConfigs', 'config'],
  ] as const)('%s returns rows from every page', async (method, path) => {
    const client = new ApiClient('/api/v1');
    const request = jest.spyOn(client, 'request')
      .mockResolvedValueOnce({ data: [{ id: 1 }], meta: { totalPages: 2 } })
      .mockResolvedValueOnce({ data: [{ id: 2 }], meta: { totalPages: 2 } });

    await expect(client[method]()).resolves.toEqual([{ id: 1 }, { id: 2 }]);
    expect(request.mock.calls).toEqual([
      [`/admin/${path}?page=1&limit=100`],
      [`/admin/${path}?page=2&limit=100`],
    ]);
  });
});

describe('server API requests', () => {
  it.each(['', '/', '/api', '/api/v1/'])('adds the API version exactly once for suffix "%s"', suffix => {
    expect(serverApiBase('https://example.test' + suffix)).toBe('https://example.test/api/v1');
  });
});
