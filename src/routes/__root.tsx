import { NotificationWelcome } from '@/features/crew/discussion-push';
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { AccountEntry } from '@/features/crew/account-entry';
import { WelcomeTutorial } from '@/features/crew/welcome-tutorial';
import { CrewProvider, useCrew } from '@/features/crew/context';
import { Toaster } from 'sonner';

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    // Replace these placeholders with the app's name and description when first building the app.
    // Each content route, / included, must still set its own head(). Never add og:image or
    // twitter:image here: every page without its own would inherit the root's preview image.
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
            { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "MYbike" },
      { title: "MYbike — Moto & Quad" },
      { name: "description", content: "Le point de rendez-vous de vos sorties moto et quad." },
      { name: "author", content: "Lovable" },
      { property: "og:title", content: "MYbike — Moto & Quad" },
      { property: "og:description", content: "Le point de rendez-vous de vos sorties moto et quad." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:site", content: "@Lovable" },
    ],
    links: [

      {
        rel: "stylesheet",
        href: appCss,
      },
            { rel: "icon", href: "/mybike-icon-192.png", type: "image/png" },
      { rel: "apple-touch-icon", href: "/mybike-icon-180.png", sizes: "180x180" },
      { rel: "manifest", href: "/mybike.webmanifest" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <head>
        <HeadContent />
        <style>{`
          .mybike-boot { min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; padding: 24px; background: #121218; color: #f5f5f6; text-align: center; font: 16px system-ui, sans-serif; }
          .mybike-boot-mark { display: grid; place-items: center; width: 64px; height: 64px; margin: 0 auto 18px; border-radius: 20px; background: #d6382c; font-weight: 850; animation: mybike-boot-turn 2.2s ease-in-out infinite; }
          .mybike-boot p { margin: 8px 0 0; color: #c1c1cc; }
          @keyframes mybike-boot-turn { 0%, 24% { transform: rotate(-8deg); } 74%, 100% { transform: rotate(352deg); } }
          @media (prefers-reduced-motion: reduce) { .mybike-boot-mark { animation: none; } }
        `}</style>
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  useEffect(() => {
    if (!document.getElementById("mybike-web-fonts")) {
      const fonts = document.createElement("link");
      fonts.id = "mybike-web-fonts";
      fonts.rel = "stylesheet";
      fonts.href = "https://fonts.googleapis.com/css2?family=Barlow:wght@400;500;600;700&family=Barlow+Condensed:ital,wght@0,500;0,600;0,700;0,800;1,700;1,800&display=swap";
      document.head.append(fonts);
    }
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("_mybike_open") === "1") {
      url.searchParams.delete("_mybike_open");
      window.history.replaceState(window.history.state, "", url.href);
    }
    void navigator.serviceWorker.register("/mybike-startup.js").then(async () => {
      const registration = await navigator.serviceWorker.ready;
      registration.active?.postMessage({ type: "prepare-home" });
    }).catch(() => {});
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <CrewProvider><AccountGate /></CrewProvider>
      <Toaster theme="dark" richColors />
    </QueryClientProvider>
  );
}

function AccountGate() {
  const { user, authReady } = useCrew();
  const pathname = useRouterState({ select: state => state.location.pathname });
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (authReady) return;
    const timeout = window.setTimeout(() => setSlow(true), 8000);
    return () => window.clearTimeout(timeout);
  }, [authReady]);
  if (pathname === '/reset-password') return <Outlet />;
  if (!authReady) return (
    <main className="mybike-boot">
      <div role="status">
        <span className="mybike-boot-mark" aria-hidden="true">MY</span>
        <strong>MYbike</strong>
                <p>{slow ? 'La connexion prend plus de temps que prévu.' : 'Vérification de ta connexion…'}</p>
        {slow && <button type="button" className="mt-4 rounded-lg border px-4 py-2" onClick={() => window.location.reload()}>
          Relancer la connexion
        </button>}
      </div>
    </main>
  );
  if (!user || user.is_anonymous) return <AccountEntry />;
  return <><Outlet /><WelcomeTutorial key={user.id} /><NotificationWelcome key={user.id} userId={user.id} /></>;
}
