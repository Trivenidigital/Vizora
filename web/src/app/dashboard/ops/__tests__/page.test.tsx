import { render, screen } from '@testing-library/react';
import OpsStatusPage from '../page';

jest.mock('@/lib/api', () => ({
  apiClient: { get: jest.fn().mockResolvedValue({ systemStatus: 'unknown' }) },
}));

it('shows the empty state until the first ops agent report', async () => {
  render(<OpsStatusPage />);
  expect(await screen.findByText(/ops agents have not reported yet/i)).toBeInTheDocument();
});
