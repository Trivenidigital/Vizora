import Link from 'next/link';
import VizoraMark from '@/components/VizoraMark';

interface ValuePanelProps {
  variant: 'register' | 'login' | 'forgot-password' | 'reset-password';
}

const labels = {
  register: 'Create your account and connect your first screen.',
  login: 'Open your library, update a playlist or check in on a screen.',
  'forgot-password': 'We’ll help you get back to your screens.',
  'reset-password': 'Choose a unique password for your workspace.',
};

export function AuthLogo() {
  return (
    <Link className="vz-logo" href="/">
      <VizoraMark />
      Vizora
    </Link>
  );
}
export default function ValuePanel({ variant }: ValuePanelProps) {
  return (
    <aside className="vz-welcome">
      <AuthLogo />
      <div>
        <p className="vz-kicker">Digital signage software</p>
        <h2>
          Every screen,
          <br />
          <em>one place.</em>
        </h2>
        <p>{labels[variant]}</p>
      </div>
      <div
        className="vz-welcome-art"
        role="img"
        aria-label="Example dashboard with a restaurant, café and market"
      />
    </aside>
  );
}
