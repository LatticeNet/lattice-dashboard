/**
 * What the server can do is told by /api/me, which a tab reads once. A tab
 * that stays open through an upgrade would go on with the old answer: tokens
 * without an end, no switches. So it is asked again when the operator comes
 * back to the tab and when a poll shows another server build. Only that one
 * read is made; a request that failed meanwhile is the operator's to repeat.
 * That the last build had no page for a service and no names says nothing of
 * the next one.
 */
import { watch } from "vue";

import { forgetNoNames } from "@/components/services/names/namesRoutes";
import { forgetServicePages } from "@/components/services/serviceRoutes";
import { forgetNoPlacement } from "@/views/fleet/placementModel";
import type { BuildInfo } from "@/lib/api";
import { useRefreshOnReturn } from "@/composables/useRefreshOnReturn";
import { useAuthStore } from "@/stores/auth";

/** One text for one build, or undefined when the server does not say which it runs. */
export function buildOf(version: Pick<BuildInfo, "server_version" | "server_commit"> | undefined): string | undefined {
  const parts = [version?.server_version, version?.server_commit].filter(Boolean);
  return parts.length ? parts.join(" ") : undefined;
}

export function useCapabilityRefresh(build: () => string | undefined): void {
  const auth = useAuthStore();
  let seen: string | undefined;
  watch(
    build,
    (now) => {
      if (!now || now === seen) return;
      const changed = seen !== undefined;
      seen = now;
      if (!changed) return;
      forgetServicePages();
      forgetNoNames();
      forgetNoPlacement();
      void auth.reread();
    },
    { immediate: true },
  );
  useRefreshOnReturn(() => void auth.reread(), { active: () => auth.isAuthenticated });
}
