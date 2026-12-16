import { useEffect, useState } from "react";
import { ApiError } from "../lib/api";
import { meQuery } from "../queries/project";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import {
  redirect,
  HeadContent,
  Scripts,
  createRootRouteWithContext,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import appCss from "../styles.css?url";
import { AppShell } from "../components/app-shell";
import { AppShellSkeleton } from "../components/app-skeleton";
import { ToastProvider } from "../components/toast";
import { clearQueryCache } from "../queries/persistence";
import { desktopInvoke, isDesktop } from "../lib/desktop";
import interFont from "../assets/inter-variable.ttf?url";
import { retireServiceWorker } from "../lib/retire-service-worker";
import { guardStrayFileDrops } from "../lib/attachments";

/** The HTML shell around every page, with the shared query client from the router context. */
export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  pendingComponent: RootPending,
  pendingMs: 0,
  pendingMinMs: 0,
  beforeLoad: async ({ context, location }) => {
    if (typeof window === "undefined") return;
    if (location.pathname.replace(/\/+$/, "") === "/signin") {
      clearQueryCache(context.queryClient);
      return;
    }

    if (context.queryClient.getQueryData(meQuery.queryKey)) {
      void context.queryClient.prefetchQuery(meQuery);
      return;
    }

    try {
      await context.queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        clearQueryCache(context.queryClient);
        if (location.pathname.replace(/\/+$/, "") === "/capture") {
          const invoke = desktopInvoke();
          if (invoke) {
            void invoke("open_signin");
            return;
          }
        }
        throw redirect({ to: "/signin" });
      }
      throw error;
    }
  },
  errorComponent: RootError,
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Super Sparrow" },
    ],
    links: [
      { rel: "icon", href: "/favicon.ico", sizes: "any" },
      { rel: "icon", href: "/favicon-48.png", type: "image/png", sizes: "48x48" },
      { rel: "preload", href: interFont, as: "font", type: "font/ttf", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: appCss },
    ],
  }),
  shellComponent: RootDocument,
  component: RootLayout,
});

function RootPending() {
  if (typeof window === "undefined") return null;
  const pathname = window.location.pathname.replace(/\/+$/, "");
  if (pathname === "/signin" || pathname === "/capture") return null;

  return <AppShellSkeleton />;
}

/** Shows startup errors with a way to sign in again. */
function RootError({ error }: ErrorComponentProps) {
  return (
    <div role="alert" className="p-8">
      <p>{error instanceof Error ? error.message : "Could not load the page"}</p>
      <a href="/signin">Sign in again</a>
    </div>
  );
}

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="scrollbar-thin [scrollbar-color:#465062_transparent]">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

/**
 * Reloads the page on Ctrl+R, Ctrl+Shift+R, or F5 in the desktop app, whose webview has no
 * browser shortcuts of its own. A browser already reloads on them. Returns the cleanup.
 */
function reloadOnShortcut(target: Window): () => void {
  if (!isDesktop()) return () => undefined;

  const reload = (event: KeyboardEvent) => {
    const ctrlR = (event.ctrlKey || event.metaKey) && !event.altKey && event.code === "KeyR";
    const f5 = event.key === "F5" && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (!ctrlR && !f5) return;
    event.preventDefault();
    event.stopPropagation();
    target.location.reload();
  };
  target.addEventListener("keydown", reload, true);
  return () => target.removeEventListener("keydown", reload, true);
}

function RootLayout() {
  const { queryClient } = Route.useRouteContext();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => guardStrayFileDrops(window), []);
  useEffect(() => reloadOnShortcut(window), []);
  useEffect(() => {
    if ("serviceWorker" in navigator)
      void retireServiceWorker(navigator.serviceWorker, window.location.origin).catch(
        () => undefined,
      );
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>{mounted ? <AppShell /> : null}</ToastProvider>
    </QueryClientProvider>
  );
}
