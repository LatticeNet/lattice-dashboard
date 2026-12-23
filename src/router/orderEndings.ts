import type { Router } from "vue-router";

/**
 * An order belongs to the page it was given on. When that page is left, what
 * still waits for the second factor is over (lib/api/orders, leavePage): it
 * must not go out from a page the operator no longer sees, and its answer
 * would have nowhere to appear. An order given outside every page goes on.
 *
 * A changed query is the same page: lists write their filters there. The
 * browser's own back and forward are the exception, because they close the
 * sheet or the dialog an order may have come from.
 *
 * Kept apart from router/index.ts (which needs a browser history) so a test
 * can drive it on a real router with a memory history.
 */
export function installOrderEndings(router: Router, end: () => void, browser?: Pick<EventTarget, "addEventListener">): void {
  router.afterEach((to, from, failure) => {
    if (!failure && to.path !== from.path) end();
  });
  browser?.addEventListener("popstate", end);
}
