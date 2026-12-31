import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import Index from '@/app/page';

jest.mock('../studio/scene', () => ({
  stage: async () => {
    throw new Error('WebGL unavailable');
  },
}));
Element.prototype.scrollIntoView = jest.fn();

// Every test here renders the entire homepage, several of them twice over a
// user interaction. Jest's 5s default is the same order of magnitude as one
// cold render of it, which makes the default a coin toss rather than a bound.
jest.setTimeout(15000);

const IN_PRICING = {
  region: 'IN',
  currency: 'INR',
  symbol: '₹',
  basic: { monthly: 399, annual: 3799 / 12 },
  pro: { monthly: 599, annual: 5799 / 12 },
  locale: 'en-IN',
};

const planCard = (tier: string) => screen.getByRole('heading', { name: tier }).closest('article')!;
const mockGeoPricing = () => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => IN_PRICING,
  }) as unknown as typeof fetch;
};

beforeEach(() => {
  jest.clearAllMocks();
  mockGeoPricing();
});

const renderPage = async () => {
  const utils = render(<Index />);
  await screen.findByDisplayValue('INR');
  return utils;
};
describe('homepage composition', () => {
  it('mounts every narrated section under the page landmarks', async () => {
    const { container } = await renderPage();

    for (const id of ['schedule', 'setup', 'features', 'pricing', 'faq', 'start']) {
      expect(container.querySelector(`#${id}`)).toBeInTheDocument();
    }

    expect(container.querySelector('main#main-content')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
  });

  it('states the promise once, in a single h1', async () => {
    await renderPage();

    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toContain('Manage every');
    expect(headings[0].textContent).toContain('one place.');
  });

  it('every in-page anchor resolves, and the account routes stay reachable', async () => {
    const { container } = await renderPage();

    const anchors = Array.from(container.querySelectorAll<HTMLAnchorElement>('a[href^="#"]'));
    expect(anchors.length).toBeGreaterThan(0);

    const dangling = anchors
      .map((a) => a.getAttribute('href')!.slice(1))
      .filter((id) => !container.querySelector(`#${id}`));
    expect(dangling).toEqual([]);

    const header = container.querySelector('header')!;
    expect(header.querySelector('a[href="/login"]')).toBeInTheDocument();
    expect(header.querySelector('a[href="/register"]')).toBeInTheDocument();

    expect(container.querySelector('a[href="mailto:support@vizora.cloud"]')).toBeInTheDocument();
    expect(container.querySelector('a[href="mailto:sales@vizora.cloud"]')).toBeInTheDocument();

    const footer = screen.getByRole('contentinfo');
    for (const href of ['/privacy', '/terms', '/refund', '/sla', '/dashboard']) {
      expect(footer.querySelector(`a[href="${href}"]`)).toBeInTheDocument();
    }
  });

  it('clicking an in-page anchor scrolls its target and puts the section in the URL', async () => {
    const user = userEvent.setup();
    const { container } = await renderPage();

    const pricing = container.querySelector('#pricing')!;
    const link = container.querySelector<HTMLAnchorElement>('nav a[href="#pricing"]')!;

    await user.click(link);

    expect(pricing.scrollIntoView).toHaveBeenCalled();
    expect(window.location.hash).toBe('#pricing');
  });

  it('leaves a modified click (open in new tab) to the native link', async () => {
    const user = userEvent.setup();
    const { container } = await renderPage();
    const link = container.querySelector<HTMLAnchorElement>('nav a[href="#faq"]')!;

    await user.keyboard('{Control>}');
    await user.click(link);
    await user.keyboard('{/Control}');

    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });
});

describe('Studio preview', () => {
  it.each(['Overview', 'Restaurant', 'Café', 'Grocery'])(
    'shows the %s camera and its fallback',
    async (label) => {
      const user = userEvent.setup();
      const { container } = await renderPage();
      const camera = within(screen.getByRole('group', { name: 'Explore the 3D demo' })).getByRole(
        'button',
        { name: label },
      );
      await user.click(camera);
      expect(camera).toHaveAttribute('aria-pressed', 'true');
      expect(container.querySelector('.view')).toHaveAttribute(
        'data-view',
        camera.getAttribute('data-viewid'),
      );
      expect(container.querySelector('.static .poster')).toBeInTheDocument();
    },
  );
  it.each([
    ['Restaurants', 'Dinner', 'Dinner menu'],
    ['Cafés', 'Afternoon', 'Bakery'],
    ['Grocery stores', 'Weekend', 'Weekend deals'],
  ])('switches the %s playlist', async (name, period, title) => {
    const user = userEvent.setup();
    const { container } = await renderPage();
    await user.click(screen.getByRole('button', { name }));
    const option = screen.getByRole('button', { name: new RegExp(period) });
    await user.click(option);
    expect(option).toHaveAttribute('aria-pressed', 'true');
    expect(container.querySelector('.screen h3')).toHaveTextContent(title);
    expect(container.querySelector('.devices')).toHaveTextContent(title);
  });
  it('keeps each selection independently and labels sample content', async () => {
    const user = userEvent.setup();
    const { container } = await renderPage();
    await user.click(screen.getByRole('button', { name: /Dinner/ }));
    await user.click(screen.getByRole('button', { name: 'Cafés' }));
    await user.click(screen.getByRole('button', { name: 'Restaurants' }));
    expect(container.querySelector('.screen')).toHaveTextContent('Dinner menu');
    expect(container.querySelector('#features')).toHaveTextContent('Sample data');
  });
  it('opens the right location from a solution link', async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.click(within(screen.getByRole('contentinfo')).getByRole('link', { name: 'Cafés' }));
    expect(window.location.hash).toBe('#schedule');
    expect(screen.getByRole('button', { name: 'Cafés' })).toHaveAttribute('aria-pressed', 'true');
  });
  it('simulates disconnection and recovery without calling the device API', async () => {
    const user = userEvent.setup();
    const { container } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Simulate an outage' }));
    expect(container.querySelectorAll('.offline')).toHaveLength(1);
    expect(container.querySelector('.latest')).toHaveTextContent('unconfirmed');
    await user.click(screen.getByRole('button', { name: 'Reconnect café screen' }));
    expect(container.querySelector('.offline')).toBeNull();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
  it('collapses navigation after mobile selection and on Escape', async () => {
    const user = userEvent.setup();
    await renderPage();
    const button = screen.getByLabelText('Toggle navigation');
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await user.click(button);
    await user.click(within(screen.getByRole('navigation')).getByText('Pricing'));
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });
  it('expands the explanation of offline playback', async () => {
    const user = userEvent.setup();
    await renderPage();
    const q = screen.getByText('What if a screen goes offline?');
    await user.click(q);
    expect(q.closest('details')).toHaveAttribute('open');
    expect(q.closest('details')).toHaveTextContent('cached');
  });
});
describe('region and billing', () => {
  it('shows current monthly and annual charges in both currencies', async () => {
    const user = userEvent.setup();
    await renderPage();
    expect(planCard('Basic')).toHaveTextContent('₹399');
    expect(planCard('Pro')).toHaveTextContent('₹599');
    await user.click(screen.getByRole('button', { name: 'Annual' }));
    expect(planCard('Basic')).toHaveTextContent('₹3,799 billed annually');
    expect(planCard('Pro')).toHaveTextContent('₹5,799 billed annually');
    await user.selectOptions(screen.getByLabelText('Currency'), 'USD');
    expect(planCard('Basic')).toHaveTextContent('$60 billed annually');
    expect(planCard('Pro')).toHaveTextContent('$6.67');
    expect(planCard('Pro')).toHaveTextContent('$80 billed annually');
    await user.click(screen.getByRole('button', { name: 'Monthly' }));
    expect(planCard('Basic')).toHaveTextContent('$6');
    expect(planCard('Pro')).toHaveTextContent('$8');
  });
  it('offers US rates when geolocation fails', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('offline'));
    render(<Index />);
    expect(await screen.findByDisplayValue('USD')).toBeVisible();
    expect(planCard('Basic')).toHaveTextContent('$6');
    expect(planCard('Pro')).toHaveTextContent('$8');
  });
});
describe('landmarks', () => {
  it('names every section on the page', async () => {
    const { container } = await renderPage();

    const unnamed = Array.from(container.querySelectorAll('section')).filter((section) => {
      if (section.getAttribute('aria-label')?.trim()) return false;
      const labelledBy = section.getAttribute('aria-labelledby');
      if (!labelledBy) return true;
      return !container.querySelector(`#${labelledBy}`)?.textContent?.trim();
    });
    expect(unnamed.map((s) => s.className)).toEqual([]);
  });
});

describe('claims audit stays applied', () => {
  it('renders none of the statements the product cannot support', async () => {
    const { container } = await renderPage();
    // Every string here is live somewhere it could leak back from: the counts,
    // the certification and the encryption badge all still render on the auth
    // screens, and the last two are the placeholder captions the diorama work
    // used while the scene was being built. The SSO badge label and its
    // sub-label rendered as separate nodes, hence the concatenated form.
    for (const claim of [
      '50,000',
      '2,500',
      'since 2024',
      'SOC 2',
      '256-bit',
      'SSOSupported',
      'AI-powered',
      'Sarah Chen',
      '4.9/5',
      'Blender render',
      'diorama render',
    ]) {
      expect(container.textContent).not.toContain(claim);
    }
  });
});
