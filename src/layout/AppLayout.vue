<script setup lang="ts">
import { ref, computed, watchEffect } from "vue";
import { storeToRefs } from "pinia";
import { useRoute } from "vue-router";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { useUiStore } from "@/stores/ui";
import { useMediaQuery } from "@/composables/useMediaQuery";
import { useAuthStore } from "@/stores/auth";
import { missingRouteScopes } from "@/router/accessModel";
import AppSidebar from "./components/AppSidebar.vue";
import AppHeader from "./components/AppHeader.vue";
import OrderStopBanner from "@/components/security/OrderStopBanner.vue";
import TrustBanner from "./components/TrustBanner.vue";
import CommandPalette from "@/components/common/CommandPalette.vue";
import RouteProgress from "@/components/common/RouteProgress.vue";
import RouteDenied from "./components/RouteDenied.vue";
import { viewportPaneBare, viewportPaneClaimed } from "./viewportPane";
import KeyboardShortcutsDialog from "./components/KeyboardShortcutsDialog.vue";
import { useKeyboardShortcuts } from "./useKeyboardShortcuts";

const ui = useUiStore();
const { density } = storeToRefs(ui);

// Sidebar collapse persists via the ui store (localStorage-backed) so the rail
// state survives reloads. The store is the single source of truth; we expose a
// computed proxy so AppSidebar's `v-model:collapsed` keeps working unchanged.
// Between md and lg the sidebar starts on its rail and that band keeps its own
// toggle (ui store), so a page there is not left about 480 px wide by default.
const mediumBand = useMediaQuery("(min-width: 768px) and (max-width: 1023.98px)");
const collapsed = computed({
  get: () => (mediumBand.value ? ui.sidebarCollapsedMedium : ui.sidebarCollapsed),
  set: (v: boolean) => (mediumBand.value ? ui.setSidebarCollapsedMedium(v) : ui.setSidebarCollapsed(v)),
});

const desktopWidth = computed({
  get: () => ui.sidebarDesktopWidth,
  set: (v: number) => ui.setSidebarDesktopWidth(v),
});

const route = useRoute();
const auth = useAuthStore();
/** The scopes the current route needs and the principal lacks, or null when it may open it. */
const deniedScopes = computed(() => missingRouteScopes(route.meta.scopes, (scopes) => auth.canAny(scopes)));

const mobileOpen = ref(false);
const commandOpen = ref(false);

// / search, j k rows, [ ] sheet, g page, ? the list (layout/keyboardShortcutsModel).
useKeyboardShortcuts();

// Reflect the persisted density preference onto <html data-density> so the
// opt-in `density-*` utilities in app.css take effect. Runs on mount and on
// every change without a websocket. Pure local UI state.
watchEffect(() => {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-density", density.value);
  }
});
</script>

<template>
  <TooltipProvider :delay-duration="200">
    <RouteProgress />
    <a
      href="#main-content"
      class="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-ring"
    >
      {{ $t('shell.header.skipToContent') }}
    </a>
    <div class="flex h-screen overflow-hidden bg-background text-foreground">
      <!-- Hidden, not unmounted, while a view has the screen to itself (the map
           in full screen), so the shell comes back as it was. -->
      <div :class="viewportPaneBare ? 'hidden' : 'contents'">
        <AppSidebar
          v-model:collapsed="collapsed"
          v-model:desktop-width="desktopWidth"
          v-model:mobile-open="mobileOpen"
          @open-command="commandOpen = true"
        />
      </div>

      <div class="flex min-h-0 min-w-0 flex-1 flex-col">
        <!-- Outside what full screen hides: a warning that can be made to disappear is missing when it matters (TrustBanner). -->
        <OrderStopBanner />
        <TrustBanner />
        <div :class="viewportPaneBare ? 'hidden' : 'contents'">
          <AppHeader
            :mobile-open="mobileOpen"
            @toggle-mobile="mobileOpen = !mobileOpen"
            @open-command="commandOpen = true"
          />
        </div>

        <!--
          Two shapes, one element. A document route scrolls here, which is what
          every content view expects. A route that claims the viewport pane (a
          sandboxed plugin frame) stops this element scrolling and becomes the
          containing block for a pane that fills it: the pane is `absolute
          inset-0`, so it fills this box no matter how many wrappers sit between
          them, and the chrome above stays put while the plugin scrolls itself.
          Both halves of that contract live here and in the claiming view.
        -->
        <main
          id="main-content"
          role="main"
          tabindex="-1"
          class="min-h-0 flex-1"
          :class="viewportPaneClaimed ? 'relative overflow-hidden' : 'overflow-y-auto'"
        >
          <!-- One measure for the whole console, centred. A view that claims the
               viewport pane (terminal, map) is exempt: it positions itself
               absolute inset-0 against this box and must stay full bleed. -->
          <div :class="viewportPaneClaimed ? 'contents' : 'mx-auto w-full max-w-(--content-max)'">
            <RouteDenied v-if="deniedScopes" :key="route.path" :scopes="deniedScopes" class="view-enter" />
            <RouterView v-else v-slot="{ Component, route }">
              <component :is="Component" :key="route.path" class="view-enter" />
            </RouterView>
          </div>
        </main>
      </div>
    </div>

    <CommandPalette v-model:open="commandOpen" />
    <KeyboardShortcutsDialog />

    <Toaster />
  </TooltipProvider>
</template>
