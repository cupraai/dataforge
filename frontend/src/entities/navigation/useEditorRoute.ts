import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useRouter, type NavigateOptions } from "@tanstack/react-router";
import { useLatestRef } from "@/shared/hooks/useLatestRef";

/** How one editor's address is read and written. The object must be a module constant. */
export interface EditorAddress<Request> {
  /** What the editor opens at this location, or null for any other place. */
  at: (pathname: string, search: Record<string, unknown>) => Request | null;
  to: (request: Request) => Pick<NavigateOptions, "to" | "params" | "search">;
  same: (a: Request | null, b: Request | null) => boolean;
  /** The folder the editor works in, whose gallery lies under it. */
  folder: (request: Request) => string;
}

export interface EditorRoute<Request> {
  /** What the open editor session was started on; null while the gallery shows. */
  request: Request | null;
  open: (request: Request) => void;
  /** The session's file moved, e.g. a new project's first save made a draft. */
  relocate: (request: Request) => void;
  /** Moves the session to another folder's file, with history as if from that gallery. */
  switchTo: (request: Request, showFolder: () => Promise<unknown>) => Promise<void>;
  /** Leaves once saved or discarded, passing the blocker; ``then`` runs in the gallery. */
  close: (then?: () => void) => void;
}

/**
 * An editor as a route over the gallery, so Back returns and Forward reopens.
 * The session keeps its request while its own saves move the address.
 */
export function useEditorRoute<Request>(
  address: EditorAddress<Request>,
  onClosed: () => void,
): EditorRoute<Request> {
  const router = useRouter();
  const location = useLocation();
  const atAddress = address.at(location.pathname, location.search);
  const [session, setSession] = useState(atAddress);
  const [moved, setMoved] = useState<Request | null>(null);
  const [passingGallery, setPassingGallery] = useState(false);
  // ``moved`` only names an editor address; null is the gallery.
  const arrived = moved !== null && address.same(atAddress, moved);
  const relocatedHere = arrived || (passingGallery && atAddress === null);
  if (passingGallery && arrived) setPassingGallery(false);
  if (!address.same(atAddress, session) && !relocatedHere) {
    setSession(atAddress);
    setMoved(null);
  }

  const onClosedRef = useLatestRef(onClosed);
  const afterCloseRef = useRef<(() => void) | null>(null);
  const wasOpenRef = useRef(session !== null);
  useEffect(() => {
    if (wasOpenRef.current && session === null) {
      onClosedRef.current();
      const after = afterCloseRef.current;
      afterCloseRef.current = null;
      after?.();
    }
    wasOpenRef.current = session !== null;
  }, [onClosedRef, session]);

  const open = useCallback(
    (request: Request) => {
      void router.navigate({
        ...address.to(request),
        state: (current) => ({ entryKey: current.entryKey, editorOverGallery: true }),
      });
    },
    [address, router],
  );

  const movedRef = useLatestRef(moved);
  const relocate = useCallback(
    (request: Request) => {
      // Already headed there; replacing during a switch could drop editorOverGallery.
      if (address.same(movedRef.current, request)) return;
      setMoved(() => request);
      void router.navigate({ ...address.to(request), replace: true, state: true });
    },
    [address, movedRef, router],
  );

  const switchTo = useCallback(
    async (request: Request, showFolder: () => Promise<unknown>) => {
      setMoved(() => request);
      setPassingGallery(true);
      await showFolder();
      open(request);
    },
    [open],
  );

  const close = useCallback(
    (then?: () => void) => {
      const { pathname, search, state } = router.history.location;
      const request = address.at(pathname, router.options.parseSearch(search));
      if (request === null) {
        then?.();
        return;
      }
      afterCloseRef.current = then ?? null;
      if (state.editorOverGallery) {
        router.history.back({ ignoreBlocker: true });
      } else {
        // Opened by address, with no gallery entry under it: turn this entry into the gallery.
        void router.navigate({
          to: "/",
          search: { path: address.folder(request) },
          replace: true,
          ignoreBlocker: true,
          state: (current) => ({ entryKey: current.entryKey }),
        });
      }
    },
    [address, router],
  );

  return { request: session, open, relocate, switchTo, close };
}
