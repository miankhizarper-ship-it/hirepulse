/**
 * Route-change focus (Phase 6B STEP 2c).
 *
 * On navigation, moves focus to the page's main heading so screen readers
 * announce the new page and keyboard users do not lose their place. The
 * heading is focused programmatically (tabindex="-1", outline suppressed by
 * CSS) - the first render is skipped so the browser keeps its normal initial
 * focus behaviour.
 */
import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

export function useRouteFocus(): void {
  const { pathname } = useLocation();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const h1 = document.querySelector<HTMLElement>("main h1");
    if (h1) {
      if (!h1.hasAttribute("tabindex")) h1.setAttribute("tabindex", "-1");
      h1.focus();
    }
  }, [pathname]);
}
