<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";
import { ArrowRight, CheckCircle2, CloudUpload, Globe, TriangleAlert } from "lucide-vue-next";

import type { DDNSView, Node } from "@/lib/api";
import { ddnsCnameInSync, ddnsNormalizeHost, ddnsRecordType, type DdnsAssessment } from "./ddnsModel";
import RowMenu, { type RowMenuItem } from "@/components/common/RowMenu.vue";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export interface AuthoritativeDnsRow {
  key: string;
  zone: string;
  fqdn: string;
  type: "A" | "AAAA" | "CNAME";
  published: string;
  liveExpected: string;
  inSync: boolean;
  ttl: number;
  provider: string;
  profile: DDNSView;
  node?: Node;
  assessment: DdnsAssessment;
}

const props = defineProps<{
  profiles: readonly DDNSView[];
  nodeById: ReadonlyMap<string, Node>;
  assessmentOf: (p: DDNSView) => DdnsAssessment;
  menuFor: (p: DDNSView) => RowMenuItem[];
}>();

const emit = defineEmits<{
  (e: "select", profile: DDNSView, opener: HTMLElement): void;
  (e: "run", profile: DDNSView): void;
}>();

const { t } = useI18n();
const selectedZone = ref("");

function rootZone(domain: string): string {
  const parts = domain.trim().toLowerCase().replace(/\.$/, "").split(".");
  if (parts.length <= 2) return parts.join(".");
  return parts.slice(-2).join(".");
}

const allRecords = computed<AuthoritativeDnsRow[]>(() => {
  const rows: AuthoritativeDnsRow[] = [];
  for (const p of props.profiles) {
    const node = props.nodeById.get(p.node_id);
    const assess = props.assessmentOf(p);
    const isCname = ddnsRecordType(p.record_type) === "cname";
    for (const dom of p.domains ?? []) {
      const zone = rootZone(dom);
      if (isCname) {
        const target = ddnsNormalizeHost(p.cname_target ?? "");
        rows.push({
          key: `${p.id}:CNAME:${dom}`,
          zone,
          fqdn: dom,
          type: "CNAME",
          published: p.last_target || target,
          liveExpected: target,
          inSync: ddnsCnameInSync(p) && assess.state === "current",
          ttl: p.ttl || 60,
          provider: p.provider || "cloudflare",
          profile: p,
          node,
          assessment: assess,
        });
      } else {
        if (p.enable_ipv4) {
          const pub = p.last_ipv4 ?? "";
          const live = node?.public_ip ?? "";
          rows.push({
            key: `${p.id}:A:${dom}`,
            zone,
            fqdn: dom,
            type: "A",
            published: pub,
            liveExpected: live,
            inSync: !!pub && (!live || pub === live) && assess.state === "current",
            ttl: p.ttl || 60,
            provider: p.provider || "cloudflare",
            profile: p,
            node,
            assessment: assess,
          });
        }
        if (p.enable_ipv6) {
          const pub = p.last_ipv6 ?? "";
          const live = node?.public_ipv6 ?? "";
          rows.push({
            key: `${p.id}:AAAA:${dom}`,
            zone,
            fqdn: dom,
            type: "AAAA",
            published: pub,
            liveExpected: live,
            inSync: !!pub && (!live || pub === live) && assess.state === "current",
            ttl: p.ttl || 60,
            provider: p.provider || "cloudflare",
            profile: p,
            node,
            assessment: assess,
          });
        }
      }
    }
  }
  return rows.sort((a, b) => a.zone.localeCompare(b.zone) || a.fqdn.localeCompare(b.fqdn) || a.type.localeCompare(b.type));
});

const zones = computed(() => {
  const counts = new Map<string, number>();
  for (const r of allRecords.value) counts.set(r.zone, (counts.get(r.zone) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
});

const visibleRecords = computed(() =>
  selectedZone.value ? allRecords.value.filter((r) => r.zone === selectedZone.value) : allRecords.value,
);

const typeBadgeClass: Record<"A" | "AAAA" | "CNAME", string> = {
  A: "border-sky-500/40 bg-sky-500/10 text-sky-400",
  AAAA: "border-violet-500/40 bg-violet-500/10 text-violet-400",
  CNAME: "border-amber-500/40 bg-amber-500/10 text-amber-400",
};
</script>

<template>
  <div class="space-y-3">
    <!-- Zone Filter Bar (Cloudflare DNS Zone Switcher style) -->
    <div v-if="zones.length > 0" class="flex flex-wrap items-center gap-1.5 text-xs">
      <button
        type="button"
        :class="cn('inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium transition-colors', !selectedZone ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-muted-foreground hover:text-foreground')"
        @click="selectedZone = ''"
      >
        <Globe class="size-3.5" aria-hidden="true" />
        {{ $t("networking.ddns.records.allZones") }} ({{ allRecords.length }})
      </button>
      <button
        v-for="[zone, count] in zones"
        :key="zone"
        type="button"
        :class="cn('inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono transition-colors', selectedZone === zone ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-muted-foreground hover:text-foreground')"
        @click="selectedZone = zone"
      >
        {{ zone }}
        <span class="text-[10px] opacity-75">{{ count }}</span>
      </button>
    </div>

    <!-- Authoritative DNS Record Table -->
    <div class="overflow-x-auto rounded-lg border border-border bg-card">
      <table class="w-full text-left text-xs">
        <thead class="border-b border-border bg-muted/40 text-muted-foreground">
          <tr>
            <th class="w-20 px-3 py-2.5 font-medium">{{ $t("networking.ddns.records.colType") }}</th>
            <th class="px-3 py-2.5 font-medium">{{ $t("networking.ddns.records.colName") }}</th>
            <th class="px-3 py-2.5 font-medium">{{ $t("networking.ddns.records.colContent") }}</th>
            <th class="px-3 py-2.5 font-medium">{{ $t("networking.ddns.records.colTTL") }}</th>
            <th class="px-3 py-2.5 font-medium">{{ $t("networking.ddns.records.colNode") }}</th>
            <th class="px-3 py-2.5 font-medium">{{ $t("networking.ddns.records.colSync") }}</th>
            <th class="w-12 px-2 py-2.5 text-right" />
          </tr>
        </thead>
        <tbody class="divide-y divide-border">
          <tr
            v-for="row in visibleRecords"
            :key="row.key"
            class="cursor-pointer transition-colors hover:bg-muted/30"
            @click="emit('select', row.profile, $event.currentTarget as HTMLElement)"
          >
            <td class="px-3 py-2.5">
              <span :class="cn('inline-flex min-w-12 justify-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold', typeBadgeClass[row.type])">
                {{ row.type }}
              </span>
            </td>
            <td class="px-3 py-2.5">
              <div class="font-mono font-medium text-foreground">{{ row.fqdn }}</div>
              <div class="text-[11px] text-muted-foreground">{{ row.profile.name }}</div>
            </td>
            <td class="px-3 py-2.5 font-mono">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="text-foreground">{{ row.published || $t("networking.ddns.nothingWritten") }}</span>
                <template v-if="row.liveExpected && row.published && row.liveExpected !== row.published">
                  <ArrowRight class="size-3 text-warning-text" aria-hidden="true" />
                  <span class="rounded bg-warning/15 px-1.5 py-0.5 text-[11px] text-warning-text">
                    {{ row.liveExpected }}
                  </span>
                </template>
              </div>
            </td>
            <td class="px-3 py-2.5 font-mono tabular text-muted-foreground">
              {{ row.ttl }}s · <span class="uppercase">{{ row.provider === "cloudflare" ? "DNS only" : row.provider }}</span>
            </td>
            <td class="px-3 py-2.5" @click.stop>
              <RouterLink
                :to="{ name: 'node-detail', params: { id: row.profile.node_id } }"
                class="font-medium text-primary hover:underline"
              >
                {{ row.node?.display_name || row.node?.name || row.profile.node_id }}
              </RouterLink>
            </td>
            <td class="px-3 py-2.5">
              <span v-if="row.inSync" class="inline-flex items-center gap-1 text-emerald-400">
                <CheckCircle2 class="size-3.5" aria-hidden="true" />
                {{ $t("networking.ddns.state.inSync") }}
              </span>
              <span v-else-if="row.assessment.state === 'failing'" class="inline-flex items-center gap-1 text-destructive">
                <TriangleAlert class="size-3.5" aria-hidden="true" />
                {{ $t("networking.ddns.state.failing") }}
              </span>
              <Badge v-else variant="outline" class="text-[10px]">
                {{ $t(`networking.ddns.state.${row.assessment.state}`) }}
              </Badge>
            </td>
            <td class="px-2 py-2.5 text-right" @click.stop>
              <RowMenu :name="row.fqdn" :items="menuFor(row.profile)" />
            </td>
          </tr>
          <tr v-if="visibleRecords.length === 0">
            <td colspan="7" class="px-3 py-8 text-center text-muted-foreground">
              {{ $t("networking.ddns.emptyDescription") }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
