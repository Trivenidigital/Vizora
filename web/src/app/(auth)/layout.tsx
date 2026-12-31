export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mkt vz-auth">
      <main id="main-content">{children}</main>
      <footer>
        <a href="/terms">Terms of Service</a>
        <a href="/privacy">Privacy Policy</a>
        <a href="mailto:support@vizora.cloud">Help</a>
      </footer>
    </div>
  );
}
