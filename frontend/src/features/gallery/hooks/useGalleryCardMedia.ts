import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useThumbnailRuntime } from "@/entities/asset/thumbnails/thumbnailContext";
import {
  galleryItemThumbnailFallbackUrl,
  galleryItemThumbnailPreviewUrl,
} from "@/entities/asset/model/thumbnail";
import { getGalleryScrollRoot } from "@/entities/asset/thumbnails/scrollRoot";
import { useThumbnailEpoch } from "@/entities/asset/thumbnails/thumbnailEpoch";
import type { GalleryMediaZones } from "@/entities/asset/thumbnails/scrollRoot";
import type { GalleryItemFile } from "@/shared/types";

export function useGalleryCardMedia(
  item: Pick<GalleryItemFile, "path" | "modified_at" | "size" | "media_type">,
) {
  const { store, visibility } = useThumbnailRuntime();
  const containerRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const consumer = useRef({});
  const [zones, setZones] = useState<GalleryMediaZones>({
    shouldLoad: false,
    shouldKeep: false,
    priority: "hidden",
  });
  const [loadedSrc, setLoadedSrc] = useState<string>();
  const epoch = useThumbnailEpoch();
  const url = galleryItemThumbnailPreviewUrl(item, epoch);
  const fallbackUrl = galleryItemThumbnailFallbackUrl(item);
  const source = useMemo(() => ({ url, fallbackUrl }), [url, fallbackUrl]);
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(url, listener),
    [store, url],
  );
  const getSnapshot = useCallback(() => store.getSnapshot(url), [store, url]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot);

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    return visibility.observe(element, getGalleryScrollRoot() ?? element.closest("main"), setZones);
  }, [visibility]);

  useLayoutEffect(() => {
    const owner = consumer.current;
    store.setDemand(
      owner,
      zones.shouldKeep || zones.shouldLoad
        ? [
            {
              ...source,
              priority: zones.shouldLoad
                ? zones.priority === "visible"
                  ? "visible"
                  : "prefetch"
                : "retain",
              recover: zones.shouldLoad,
            },
          ]
        : [],
    );
  }, [source, store, zones]);

  useLayoutEffect(() => {
    const owner = consumer.current;
    return () => store.setDemand(owner, []);
  }, [store]);

  const src = snapshot.status === "ready" ? snapshot.src : undefined;
  const showImage = Boolean(src && (zones.shouldLoad || zones.shouldKeep));
  const ready = Boolean(src && loadedSrc === src);
  const handleReady = useCallback(() => {
    const image = imageRef.current;
    if (src && image?.getAttribute("src") === src) setLoadedSrc(src);
  }, [src]);
  if (!showImage && loadedSrc !== undefined) setLoadedSrc(undefined);
  useLayoutEffect(() => {
    if (!showImage) return;
    const image = imageRef.current;
    if (image?.complete && image.naturalWidth > 0) handleReady();
  }, [showImage, handleReady]);

  const handleError = useCallback(() => {
    setLoadedSrc(undefined);
    store.reportError(url, snapshot);
  }, [store, url, snapshot]);

  return { containerRef, imageRef, showImage, ready, src, handleReady, handleError };
}
