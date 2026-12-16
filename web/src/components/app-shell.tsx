import { refreshLiveEvents } from "../queries/live-events";
import { desktopNotifier } from "../queries/desktop-notifications";
import type { ActivityEvent } from "../lib/types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../lib/api";
import { ProjectOnboarding } from "./project-onboarding";
import { meQuery, projectsQuery } from "../queries/project";
import { useEffect, useState } from "react";
import { Outlet, useMatches, useRouter } from "@tanstack/react-router";
import { CommandPalette } from "./command-palette";
import { AppFrame } from "./app-frame";
import { AppShellSkeleton, PageContentSkeleton } from "./app-skeleton";
import { clearQueryCache } from "../queries/persistence";
import { ShortcutHelp, useGlobalShortcuts } from "./shortcuts";
import { QuickCapture } from "./quick-capture";
import { matchesChord } from "../lib/shortcuts";
import { desktopInvoke, isDesktop } from "../lib/desktop";
import { KeyboardShortcutsProvider, useKeyboardShortcuts } from "./keyboard-shortcuts-provider";
import { PersonalProvider } from "../lib/personal-store";

/**
 * The frame around every signed-in page: the sidebar, the page itself, and the command palette.
 * A route whose static data sets `bare` renders on its own, without the frame.
 */
export function AppShell() {
  return (
    <KeyboardShortcutsProvider>
      <Shell />
    </KeyboardShortcutsProvider>
  );
}

/** Renders the signed-in application and its shared keyboard surfaces. */
function Shell() {
  const { bindings, recording } = useKeyboardShortcuts();
  const router = useRouter();
  const bare = useMatches({ select: (matches) => matches.some((match) => match.staticData.bare) });
  const client = useQueryClient();

  useEffect(() => {
    if (bare) return;
    const host = window as Window & { __sparrowNavigate?: (href: string) => void };
    host.__sparrowNavigate = (href: string) => {
      void router.navigate({ href });
    };
    return () => {
      delete host.__sparrowNavigate;
    };
  }, [bare, router]);
  const projects = useQuery({ ...projectsQuery, enabled: !bare });
  const identity = useQuery({ ...meQuery, enabled: !bare });
  useEffect(() => {
    if (identity.error instanceof ApiError && identity.error.status === 401) {
      clearQueryCache(client);
      window.location.assign("/signin");
    }
  }, [identity.error, client]);
  useEffect(() => {
    if (bare) return;
    let stream: EventSource;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let hasConnected = false;
    const changes: ActivityEvent[] = [];
    const notifier = desktopNotifier(client);
    const connect = () => {
      stream = new EventSource("/api/events/stream");
      stream.addEventListener("change", (message: MessageEvent<string>) => {
        try {
          const event = JSON.parse(message.data) as ActivityEvent;
          if (!event || typeof event.target_type !== "string" || !event.payload) return;
          changes.push(event);
          notifier.push([event]);
          timer ??= setTimeout(() => {
            timer = undefined;
            refreshLiveEvents(client, changes.splice(0));
          }, 100);
        } catch {
          // Ignore malformed events; reconnecting refreshes the cached state.
        }
      });
      stream.onopen = () => {
        if (hasConnected) {
          void client.invalidateQueries({}, { cancelRefetch: false });
        }
        hasConnected = true;
      };
      stream.onerror = () => {
        void client.invalidateQueries({ queryKey: meQuery.queryKey });
      };
    };
    const close = () => {
      stream.close();
      clearTimeout(timer);
      timer = undefined;
      changes.length = 0;
      notifier.stop();
    };
    const resume = (event: PageTransitionEvent) => {
      if (event.persisted) connect();
    };
    connect();
    window.addEventListener("pagehide", close);
    window.addEventListener("pageshow", resume);
    return () => {
      close();
      window.removeEventListener("pagehide", close);
      window.removeEventListener("pageshow", resume);
    };
  }, [bare, client]);
  const desktop = isDesktop();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureMounted, setCaptureMounted] = useState(false);
  useGlobalShortcuts(() => setHelpOpen(true));

  // The personal capture binding works even while typing. In the desktop app, always delegate to
  // the standalone capture window instead of opening an in-page overlay inside the main window.
  useEffect(() => {
    if (bare) return;
    const toggle = (event: KeyboardEvent) => {
      if (
        recording ||
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        !matchesChord(event, bindings.quickCapture)
      )
        return;
      event.preventDefault();
      const invoke = desktopInvoke();
      if (invoke) {
        void invoke("toggle_quick_capture");
        return;
      }
      setCaptureMounted(true);
      setCaptureOpen((open) => !open);
    };
    window.addEventListener("keydown", toggle, true);
    return () => window.removeEventListener("keydown", toggle, true);
  }, [bare, bindings.quickCapture, recording]);

  useEffect(() => {
    const openOnShortcut = (event: KeyboardEvent) => {
      if (
        !recording &&
        !event.defaultPrevented &&
        !event.repeat &&
        !event.isComposing &&
        matchesChord(event, bindings.palette)
      ) {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };

    window.addEventListener("keydown", openOnShortcut);

    return () => window.removeEventListener("keydown", openOnShortcut);
  }, [bindings.palette, recording]);

  if (bare) return <Outlet />;
  if (!identity.data) return <AppShellSkeleton />;
  if (projects.data?.length === 0) return <ProjectOnboarding />;

  return (
    <PersonalProvider key={identity.data.id} actorId={identity.data.id}>
      <AppFrame>
        {projects.error && (
          <div role="alert" className="px-8 py-4 text-[#f38b8b]">
            <p>{projects.error.message}</p>
            <button onClick={() => void projects.refetch()}>Try again</button>
          </div>
        )}
        {!projects.data && !projects.error && <PageContentSkeleton />}
        {!!projects.data?.length && <Outlet />}
        {!!projects.data?.length && (
          <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
        )}
        <ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
        {!desktop && captureMounted && !!projects.data?.length && (
          <QuickCapture open={captureOpen} onClose={() => setCaptureOpen(false)} />
        )}
      </AppFrame>
    </PersonalProvider>
  );
}
