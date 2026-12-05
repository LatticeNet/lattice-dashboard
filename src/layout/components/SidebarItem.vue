<script setup lang="ts">
import { computed } from "vue";
import { RouterLink } from "vue-router";
import { useI18n } from "vue-i18n";
import { Package, Pin, PinOff } from "lucide-vue-next";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { NavItem } from "@/router/nav";
import { formatBadge, type NavSignal } from "../navSignals";

const props = defineProps<{
  item: NavItem;
  collapsed: boolean;
  /** Manifest titles are already user-facing and do not have static i18n keys. */
  plugin?: boolean;
  /** Optional section context shown in the collapsed-rail tooltip. */
  context?: string;
  pinnable?: boolean;
  pinned?: boolean;
  /** Live state for this destination: pending work, or something failing. */
  signal?: NavSignal;
}>();

const emit = defineEmits<{
  (e: "toggle-pin", id: string): void;
}>();

const { t } = useI18n();
/** A plugin's page, in Extensions or placed in a console section. */
const isPlugin = computed(() => props.plugin || !!props.item.plugin);
const label = computed(() => (isPlugin.value ? props.item.title : t(`nav.items.${props.item.name}`)));
/**
 * A plugin page placed among console pages carries a small mark naming the
 * plugin, so the operator still knows a sandboxed frame is talking (design
 * 10). In Extensions the plugin's group header already says so.
 */
const pluginMark = computed(() =>
  props.item.plugin && !props.plugin ? t("shell.sidebar.pluginMark", { name: props.item.plugin.name }) : "",
);

/**
 * Overview lives at "/" and would otherwise read as active everywhere, so it is
 * the one destination matched exactly. Everything else matches by prefix on
 * purpose: /nodes/:id is still Nodes, and a detail page that unhighlights its
 * own section is how an operator loses track of where they are.
 */
const exact = computed(() => props.item.path === "/");

const base =
  "group/item relative flex h-8.5 items-center gap-2.5 rounded-md px-3 text-[13px] outline-none transition-colors focus-visible:ring-ring/50 focus-visible:ring-[3px]";
const idle =
  "text-sidebar-foreground/78 hover:bg-sidebar-accent/55 hover:text-sidebar-accent-foreground";
const active =
  "bg-sidebar-accent/90 font-medium text-sidebar-accent-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-[2.5px] before:rounded-r-full before:bg-sidebar-primary";
</script>

<template>
  <RouterLink v-slot="{ href, navigate, isActive, isExactActive }" :to="item.path" custom>
    <Tooltip v-if="collapsed" :delay-duration="0">
      <TooltipTrigger as-child>
        <a
          :href="href"
          data-nav-row
          :data-active="(exact ? isExactActive : isActive) ? 'true' : 'false'"
          :aria-current="(exact ? isExactActive : isActive) ? 'page' : undefined"
          :class="cn(base, idle, 'justify-center px-0', (exact ? isExactActive : isActive) && active)"
          @click="navigate"
        >
          <span class="relative">
            <component :is="item.icon" class="size-4 shrink-0" aria-hidden="true" />
            <span
              v-if="signal"
              :class="cn(
                'absolute -right-1 -top-1 size-2 rounded-full ring-2 ring-sidebar',
                signal.tone === 'attention' ? 'bg-destructive' : 'bg-warning',
              )"
              aria-hidden="true"
            />
          </span>
          <span class="sr-only">{{ label }}<template v-if="pluginMark">, {{ pluginMark }}</template><template v-if="signal">, {{ signal.label }}</template></span>
        </a>
      </TooltipTrigger>
      <TooltipContent side="right">
        <div class="font-medium">{{ label }}</div>
        <div v-if="signal" class="text-[10px]" :class="signal.tone === 'attention' ? 'text-destructive' : 'text-warning'">
          {{ signal.label }}
        </div>
        <div v-if="pluginMark" class="text-[10px] text-muted-foreground">{{ pluginMark }}</div>
        <div v-if="context" class="text-[10px] text-muted-foreground">{{ context }}</div>
      </TooltipContent>
    </Tooltip>

    <div v-else class="group/nav-item relative flex items-center rounded-md">
      <a
        :href="href"
        data-nav-row
        :data-active="(exact ? isExactActive : isActive) ? 'true' : 'false'"
        :aria-current="(exact ? isExactActive : isActive) ? 'page' : undefined"
        :class="cn(base, idle, 'min-w-0 flex-1', pinnable && 'pr-10', (exact ? isExactActive : isActive) && active)"
        @click="navigate"
      >
        <component :is="item.icon" class="size-4 shrink-0" aria-hidden="true" />
        <span class="truncate" :title="label">{{ label }}</span>
        <span v-if="pluginMark" class="inline-flex shrink-0" :title="pluginMark" data-plugin-mark>
          <Package class="size-3 text-muted-foreground/80" aria-hidden="true" />
          <span class="sr-only">{{ pluginMark }}</span>
        </span>
        <span
          v-if="signal"
          :class="cn(
            'ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums',
            signal.tone === 'attention'
              ? 'bg-destructive/15 text-destructive'
              : 'bg-warning/15 text-warning',
          )"
          :title="signal.label"
        >
          {{ formatBadge(signal.count) }}
        </span>
      </a>
      <button
        v-if="pinnable"
        type="button"
        :class="
          cn(
            'absolute right-0 grid size-9 place-items-center rounded text-sidebar-foreground/55 outline-none transition-opacity hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring/50 md:right-1.5 md:size-6',
            pinned
              ? 'opacity-70 hover:opacity-100'
              : 'opacity-0 group-hover/nav-item:opacity-60 hover:opacity-100 focus-visible:opacity-100',
          )
        "
        :aria-label="pinned ? $t('shell.sidebar.unpin') : $t('shell.sidebar.pin')"
        :title="pinned ? $t('shell.sidebar.unpin') : $t('shell.sidebar.pin')"
        @click="emit('toggle-pin', item.name)"
      >
        <PinOff v-if="pinned" class="size-3.5" aria-hidden="true" />
        <Pin v-else class="size-3.5" aria-hidden="true" />
      </button>
    </div>
  </RouterLink>
</template>
