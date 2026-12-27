import { LoginForm } from "./LoginForm";

export default function HostLoginPage() {
  return (
    <main className="mf-shell flex items-center justify-center p-4 sm:p-8">
      <div className="mf-card w-full max-w-sm p-6 sm:p-8">
        <h1 className="text-xl font-semibold">Host sign in</h1>
        <p className="mt-1 text-sm" style={{ color: "var(--mf-muted)" }}>
          meetflow-scedular
        </p>
        <LoginForm />
      </div>
    </main>
  );
}
