<script setup lang="ts">
import { computed, nextTick, ref, watch, watchEffect } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { useEventListener } from "@vueuse/core";
import {
  PopoverRoot,
  PopoverTrigger,
  PopoverPortal,
  PopoverContent,
} from "reka-ui";
import { Menu, Palette, LogOut, User, KeyRound, Search, RotateCcw } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  breadcrumbTrail,
  commandShortcutKey,
  currentPlatformIsApple,
  documentTitle,
  opensCommandPalette,
  resolvePluginBreadcrumb,
  type Crumb,
} from "@/layout/headerModel";
import { keyTargetOf } from "@/layout/keyboardShortcutsModel";
import { useAuthStore } from "@/stores/auth";
import { objectTitle } from "@/layout/useObjectTitle";
import { resetRestoredView, restoredView, viewQueriesEqual, viewQuery } from "@/router/viewMemory";
import { NAV } from "@/router/nav";
import { usePluginContributions } from "@/composables/usePluginContributions";
import { officialPageTitleKey } from "@/layout/navigationModel";
import ThemeToggle from "./ThemeToggle.vue";
import AppearanceMenu from "./AppearanceMenu.vue";
import RecentErrors from "./RecentErrors.vue";
import SovereignPulseStrip from "./SovereignPulseStrip.vue";

const props = defineProps<{ mobileOpen: boolean }>();

const emit = defineEmits<{
  (e: "toggle-mobile"): void;
  (e: "open-command"): void;
}>();

/**
 * Closing the drawer with Escape leaves focus on a node that just went inert,
 * which drops the caret back to the document body. Put it where the operator
 * left it: on the control that opened the thing.
 */
const mobileToggle = ref<InstanceType<typeof Button> | null>(null);
watch(
  () => props.mobileOpen,
  async (open, wasOpen) => {
    if (open || !wasOpen || typeof document === "undefined") return;
    // flush: "post" plus a tick, because the caret is only orphaned once the
    // drawer has actually gone inert. Checking before that always sees the
    // still-focused element inside it and declines to do anything.
    await nextTick();
    const active = document.activeElement;
    const drawer = document.getElementById("app-sidebar");
    const stranded = !active || active === document.body || !!drawer?.contains(active);
    if (!stranded) return;
    (mobileToggle.value?.$el as HTMLElement | undefined)?.focus();
  },
  { flush: "post" },
);

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const { t } = useI18n();

// Plugin-contributed views (design-10) have a dynamic title/section that no
// static `nav.items.*` / NAV section owns. Resolve them from the live
// contribution instead, so the breadcrumb matches the page heading.
const { findPlugin, findView } = usePluginContributions();
const pluginCtx = computed(() => {
  if (route.name !== "plugin-view") return null;
  const rawRoute = route.params.route;
  return {
    pluginId: String(route.params.pluginId ?? ""),
    viewRoute: Array.isArray(rawRoute) ? rawRoute.join("/") : String(rawRoute ?? ""),
  };
});

const title = computed(() => {
  const ctx = pluginCtx.value;
  if (ctx) {
    // An official page the console names by what it does (design 32 D3),
    // the same name the sidebar row shows.
    const plugin = findPlugin(ctx.pluginId);
    const titleKey = officialPageTitleKey(ctx.pluginId, ctx.viewRoute, plugin?.publisher);
    return resolvePluginBreadcrumb({
      pluginId: ctx.pluginId,
      pluginDisplayName: plugin?.name,
      viewTitle: titleKey ? t(`nav.items.${titleKey}`) : findView(ctx.pluginId, ctx.viewRoute)?.title,
      viewRoute: ctx.viewRoute,
    }).title;
  }
  return route.name ? t("nav.items." + String(route.name)) : t("nav.items.overview");
});

/**
 * Breadcrumb section, resolved from the NAV IA by matching the current route's
 * name back to its owning section id. Using the id (not route.meta.section,
 * which holds the raw English title) lets us render the localized
 * `nav.sections.*` label. Falls back to "" when no section owns the route.
 */
const sectionLabel = computed(() => {
  const ctx = pluginCtx.value;
  if (ctx) {
    return resolvePluginBreadcrumb({
      pluginId: ctx.pluginId,
      pluginDisplayName: findPlugin(ctx.pluginId)?.name,
      viewTitle: findView(ctx.pluginId, ctx.viewRoute)?.title,
      viewRoute: ctx.viewRoute,
    }).sectionLabel;
  }
  const name = route.name ? String(route.name) : "";
  const section = NAV.find((s) => s.items.some((item) => item.name === name));
  return section && section.id !== "overview" ? t("nav.sections." + section.id) : "";
});

/**
 * The trail for a console route: Section / Collection / Object, each earlier
 * crumb a link (design 23, section 3.10). Plugin views keep the plugin name
 * as their section, as text.
 */
const trail = computed<Crumb[]>(() => {
  if (pluginCtx.value) return [];
  const name = route.name ? String(route.name) : "overview";
  return breadcrumbTrail(name, NAV, (item) => !item.scopes?.length || auth.canAny([...item.scopes]));
});

/**
 * Each tab names its page, and the object when one is open (a node page, an
 * object sheet): "dmit-la-1 · Nodes · Lattice". The header owns this because
 * it already resolves the page title, plugin views included.
 */
watchEffect(() => {
  if (typeof document === "undefined") return;
  document.title = documentTitle({ page: title.value, object: objectTitle.value });
});

function crumbLabel(crumb: Crumb): string {
  if (crumb.kind === "section") return t("nav.sections." + crumb.id);
  if (crumb.kind === "collection") return t("nav.items." + crumb.name);
  return title.value;
}

const accountLabel = computed(
  () => auth.principal?.username || auth.principal?.actor_id || t("shell.header.account"),
);

// Cmd/Ctrl+K opens the command palette (headerModel.opensCommandPalette
// decides which chord counts where). The hint names this keyboard's chord.
const apple = currentPlatformIsApple();
const shortcutKey = commandShortcutKey(apple);

useEventListener(window, "keydown", (e: KeyboardEvent) => {
  // xterm's hidden input reads as "terminal": Ctrl+K there is the shell's.
  if (e.repeat || !opensCommandPalette(e, { apple, target: keyTargetOf(document.activeElement) })) return;
  e.preventDefault();
  emit("open-command");
});

/**
 * Reset view, while the page still shows the view a navigation restored
 * (router/viewMemory). Once the operator changes the view it is theirs, and
 * the control goes.
 */
const viewRestored = computed(() => {
  const restored = restoredView.value;
  return !!restored && restored.path === route.path && viewQueriesEqual(viewQuery(route.query), restored.query);
});

function resetView() {
  resetRestoredView(router);
}

async function logout() {
  await auth.logout();
  router.push("/login");
}

function openSecurity() {
  router.push({ name: "settings-security" });
}
</script>

<template>
  <header
    class="sticky top-0 z-10 flex h-14 items-center gap-2 border-b border-border bg-background px-4"
    data-app-header
  >
    <!-- Mobile hamburger -->
    <Button
      ref="mobileToggle"
      variant="ghost"
      size="icon"
      class="md:hidden"
      :aria-label="$t('shell.sidebar.toggle')"
      :aria-expanded="mobileOpen"
      aria-controls="app-sidebar"
      @click="$emit('toggle-mobile')"
    >
      <Menu class="size-4" />
    </Button>

    <!-- Breadcrumb: Section / Page -->
    <nav :aria-label="$t('shell.header.breadcrumb')" class="flex min-w-0 items-center text-sm">
      <template v-if="pluginCtx">
        <span v-if="sectionLabel" class="hidden truncate text-muted-foreground sm:inline">
          {{ sectionLabel }}
          <span class="px-1.5 text-muted-foreground/50" aria-hidden="true">/</span>
        </span>
        <span class="truncate font-medium" aria-current="page">{{ title }}</span>
      </template>
      <template v-else>
        <template v-for="crumb in trail" :key="crumb.kind === 'section' ? crumb.id : crumb.name">
          <span v-if="crumb.kind !== 'page'" :class="crumb.kind === 'section' ? 'hidden min-w-0 items-center sm:inline-flex' : 'inline-flex min-w-0 items-center'">
            <RouterLink
              v-if="crumb.to"
              :to="crumb.to"
              class="truncate rounded-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {{ crumbLabel(crumb) }}
            </RouterLink>
            <span v-else class="truncate text-muted-foreground">{{ crumbLabel(crumb) }}</span>
            <span class="px-1.5 text-muted-foreground/50" aria-hidden="true">/</span>
          </span>
          <span v-else class="truncate font-medium" aria-current="page">{{ crumbLabel(crumb) }}</span>
        </template>
      </template>
    </nav>

    <Button
      v-if="viewRestored"
      variant="ghost"
      size="sm"
      class="h-8 shrink-0 gap-1.5 px-2 text-xs text-muted-foreground pointer-coarse:size-11 pointer-coarse:px-0 sm:pointer-coarse:w-auto sm:pointer-coarse:px-2"
      :title="$t('shell.header.viewRestored')"
      data-reset-view
      @click="resetView"
    >
      <RotateCcw class="size-3.5" aria-hidden="true" />
      <span class="sr-only sm:not-sr-only">{{ $t('shell.header.resetView') }}</span>
    </Button>

    <div class="ml-auto flex items-center gap-1.5">
      <SovereignPulseStrip />

      <!-- Command palette trigger -->
      <Button
        variant="outline"
        size="sm"
        class="hidden h-8 gap-2 px-2.5 text-muted-foreground sm:inline-flex"
        :aria-label="$t('shell.command.open')"
        @click="emit('open-command')"
      >
        <Search class="size-4" aria-hidden="true" />
        <span class="text-xs">{{ $t('shell.command.search') }}</span>
        <kbd
          class="pointer-events-none ml-1 inline-flex h-5 select-none items-center gap-0.5 rounded border bg-muted px-1.5 font-mono text-[10px] font-medium text-muted-foreground"
        >
          {{ $t(shortcutKey) }}
        </kbd>
      </Button>
      <Button
        variant="ghost"
        size="icon"
        class="sm:hidden"
        :aria-label="$t('shell.command.open')"
        @click="emit('open-command')"
      >
        <Search class="size-4" aria-hidden="true" />
      </Button>

      <RecentErrors />

      <ThemeToggle />

      <!-- Appearance -->
      <PopoverRoot>
        <PopoverTrigger as-child>
          <Button variant="ghost" size="icon" :aria-label="$t('shell.header.appearance')">
            <Palette class="size-4" />
          </Button>
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent
            :side-offset="8"
            align="end"
            class="z-50 rounded-md border bg-popover p-2 text-popover-foreground shadow-lg outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
          >
            <AppearanceMenu />
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>

      <!-- User menu -->
      <PopoverRoot>
        <PopoverTrigger as-child>
          <Button variant="ghost" size="icon" :aria-label="$t('shell.header.account')">
            <User class="size-4" />
          </Button>
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent
            :side-offset="8"
            align="end"
            class="z-50 w-56 rounded-md border bg-popover p-1 text-popover-foreground shadow-lg outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
          >
            <div class="px-2 py-1.5">
              <p class="text-xs text-muted-foreground">{{ $t('shell.header.signedInAs') }}</p>
              <p class="truncate font-mono text-sm font-medium">{{ accountLabel }}</p>
            </div>
            <Separator class="my-1" />
            <Button
              variant="ghost"
              class="w-full justify-start gap-2"
              @click="openSecurity"
            >
              <KeyRound class="size-4" aria-hidden="true" />
              {{ $t('shell.header.permissions') }}
            </Button>
            <Button
              variant="ghost"
              class="w-full justify-start gap-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
              @click="logout"
            >
              <LogOut class="size-4" aria-hidden="true" />
              {{ $t('shell.header.logout') }}
            </Button>
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>
    </div>
  </header>
</template>
