import { useEffect } from "react";

export const BUSY_FAVICON = "/favicon-busy.svg";

/** While `busy`, the tab shows the heated anvil buddy, so a background tab tells that jobs run. */
export function useBusyFavicon(busy: boolean): void {
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
    const idle = link?.getAttribute("href");
    if (!busy || !link || idle == null) return;
    link.setAttribute("href", BUSY_FAVICON);
    return () => link.setAttribute("href", idle);
  }, [busy]);
}
