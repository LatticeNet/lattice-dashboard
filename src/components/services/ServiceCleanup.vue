<script setup lang="ts">
/**
 * What looks left over on the machines, at the end of All services: expired
 * certificates nobody was seen using, containers that exited over a week ago
 * and processes outside any service (design 35, slice S2).
 *
 *   > Possible leftovers  7
 *
 * One quiet line that opens to the rows. It is not there when nothing is left
 * over, and it says so when the list could not be read. It offers no action:
 * Lattice cannot see every use, so the decision and the change stay with the
 * operator, on the machine.
 */
import { computed, ref, useId } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, type RouteLocationRaw } from "vue-router";
import { ChevronDown, TriangleAlert } from "lucide-vue-next";

import { ApiError, api, type CleanupItem } from "@/lib/api";
import { useAsyncData } from "@/composables/useAsyncData";
import { proofReason } from "@/components/common/proofModel";
import { Button } from "@/components/ui/button";
import { formatAge, formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth";
import { serviceRowTarget } from "@/views/fleet/attentionModel";

import { cleanupGroups, cleanupView, knownCleanupKind, type CleanupRow } from "./serviceCleanupModel";

/** These rows change over days, and the read goes over every machine. */
const CLEANUP_POLL_MS = 300_000;

const { t, locale } = useI18n();
const canRead = useAuthStore().can("node:read");

const list = useAsyncData<CleanupItem[]>((signal) => api.services.cleanup({ signal }).then((report) => report.items ?? []), {
  immediate: canRead,
  pollInterval: canRead ? CLEANUP_POLL_MS : 0,
});

const open = ref(false);
const listId = useId();
const view = computed(() => cleanupView(list.data.value, list.error.value && { status: list.error.value instanceof ApiError ? list.error.value.status : undefined }));
const groups = computed(() => cleanupGroups(list.data.value ?? []));
const count = computed(() => list.data.value?.length ?? 0);
const reason = computed(() => (list.error.value ? proofReason(list.error.value) : ""));

function kindLabel(kind: string): string {
  const known = knownCleanupKind(kind);
  return known ? t(`fleet.services.cleanup.kind.${known}`) : kind;
}

function nameOf(row: CleanupRow): string {
  if (row.uid === undefined) return row.name;
  return t("fleet.services.nameWithUser", { name: row.name, user: row.uid === "0" ? "root" : t("fleet.services.user", { uid: row.uid }) });
}

function sinceOf(kind: string, row: CleanupRow): string {
  if (!row.since) return "";
  const age = formatAge((list.lastUpdated.value ?? Date.now()) - Date.parse(row.since), locale.value);
  return t(`fleet.services.cleanup.since.${kind === "certificate" || kind === "container" ? kind : "other"}`, { age });
}

function detailOf(row: CleanupRow): string {
  return "text" in row.detail ? row.detail.text : t(`fleet.services.cleanup.detail.${row.detail.key}`, row.detail.params);
}

function nodeTarget(row: CleanupRow): RouteLocationRaw {
  return row.listed ? serviceRowTarget(row.nodeId, row.id) : { name: "node-detail", params: { id: row.nodeId }, query: { view: "services" } };
}
</script>

<template>
  <section v-if="view.state === 'failed'" class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-3 text-xs" data-testid="service-cleanup-failed">
    <p class="flex min-w-0 items-start gap-1.5 text-warning-text">
      <TriangleAlert class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span class="min-w-0 break-words">{{ t("fleet.services.cleanup.failed", { reason }) }}</span>
    </p>
    <Button variant="outline" size="sm" type="button" class="pointer-coarse:h-11" :disabled="list.loading.value" @click="list.refresh()">{{ t("common.actions.retry") }}</Button>
  </section>

  <section v-else-if="view.state === 'list'" class="border-t border-border pt-1" data-testid="service-cleanup">
    <h2>
      <button
        type="button"
        class="-mx-1 inline-flex min-h-8 items-center gap-1.5 rounded-sm px-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
        :aria-expanded="open"
        :aria-controls="listId"
        @click="open = !open"
      >
        <ChevronDown :class="cn('size-4 transition-transform', !open && '-rotate-90')" aria-hidden="true" />
        {{ t("fleet.services.cleanup.title") }}
        <span class="tabular">{{ formatCount(count) }}</span>
      </button>
    </h2>
    <div v-if="open" :id="listId" class="space-y-5 pt-2">
      <p v-if="view.stale" class="flex items-start gap-1.5 text-xs text-warning-text">
        <TriangleAlert class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span class="min-w-0 break-words">{{ t("fleet.services.cleanup.stale", { reason }) }}</span>
      </p>
      <section v-for="group in groups" :key="group.kind" :data-cleanup-kind="group.kind">
        <h3 class="text-xs font-medium text-foreground">
          {{ kindLabel(group.kind) }} <span class="tabular font-normal text-muted-foreground">{{ formatCount(group.rows.length) }}</span>
        </h3>
        <p v-if="group.kind === 'certificate'" class="mt-0.5 text-xs text-muted-foreground">{{ t("fleet.services.cleanup.note.certificate") }}</p>
        <ul class="mt-1.5 divide-y divide-border border-y border-border">
          <!-- One grid for every kind, so the machine, the age and the detail keep their lines down the whole section. -->
          <li
            v-for="row in group.rows"
            :key="row.id"
            class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 py-2 text-xs md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_8rem_minmax(0,4fr)] md:items-baseline"
          >
            <span class="min-w-0 break-words font-mono text-foreground max-md:col-span-2">{{ nameOf(row) }}</span>
            <RouterLink
              :to="nodeTarget(row)"
              class="w-fit max-w-full truncate rounded-sm text-foreground underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
              :title="row.nodeName"
            >
              {{ row.nodeName }}
            </RouterLink>
            <span :class="cn('text-muted-foreground', !row.since && 'max-md:hidden')">{{ sinceOf(group.kind, row) }}</span>
            <span class="min-w-0 break-words text-muted-foreground max-md:col-span-2">{{ detailOf(row) }}</span>
          </li>
        </ul>
      </section>
    </div>
  </section>
</template>
