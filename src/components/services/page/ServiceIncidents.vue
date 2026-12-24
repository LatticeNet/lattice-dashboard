<script setup lang="ts">
/** The open incidents about the service, one line each. What to do about one is on Monitoring, where the line leads. */
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";
import { AlertTriangle, OctagonAlert } from "lucide-vue-next";

import type { Incident, ServiceItem } from "@/lib/api";
import { formatAge } from "@/lib/format";
import { incidentSeverity } from "@/lib/incidentSeverity";
import { cn } from "@/lib/utils";
import { attentionClaim, incidentTarget, readAttention } from "@/views/fleet/attentionModel";
import { compareIncidents, isActive } from "@/views/fleet/incidentsModel";

import { sectionView } from "../servicePageModel";
import SectionNote from "./SectionNote.vue";

const props = defineProps<{ incidents: ServiceItem["incidents"]; checks: ServiceItem["checks"]; now: number }>();

const { t, locale } = useI18n();

const items = computed(() => (props.incidents?.items ?? []).filter(isActive).sort((a, b) => compareIncidents(a, b, props.now)));
const view = computed(() => sectionView(props.incidents, items.value.length > 0));

/** As Monitoring words it, for what a service's page can have: a service, a certificate, a protection or a check. The server's own title for any other. */
function claim(incident: Incident): string {
  const attention = readAttention(incident);
  const named = attention && attentionClaim(incident, attention);
  if (!named) {
    const subject = props.checks?.items?.find((check) => check.id === incident.monitor_id)?.name || incident.subject || "";
    if (subject && incident.kind === "monitor.down") return t("fleet.keepalive.claim.monitor_downAlone", { subject });
    if (subject && incident.kind === "path.degraded") return t("fleet.keepalive.claim.path_degraded", { subject });
    return incident.title || subject || incident.kind;
  }
  return t(`fleet.keepalive.${named.key}`, { ...named.params, name: attention.name, node: incident.node_name || incident.node_id || "" }, Number(named.params?.n ?? 1));
}
function since(incident: Incident): string {
  const at = Date.parse(incident.opened_at ?? incident.since ?? "");
  return Number.isNaN(at) ? "" : formatAge(props.now - at, locale.value);
}
</script>

<template>
  <!-- Nothing open is not worth a line. That it could not be told is. -->
  <section v-if="view.state !== 'none'" :aria-label="t('servicePage.incidents.title')" data-place data-section="incidents">
    <div v-if="view.state !== 'ok'" class="flex flex-wrap gap-x-2 text-sm text-muted-foreground">
      <span>{{ t("servicePage.incidents.title") }}{{ t("fleet.services.signing.colon") }}</span>
      <SectionNote :view="view" none="" :now="now" />
    </div>
    <ul v-else class="divide-y divide-border rounded-md border border-border" data-testid="service-incidents">
      <li v-for="incident in items" :key="incident.id">
        <RouterLink
          :to="incidentTarget(incident)"
          class="flex min-h-9 items-start gap-2.5 px-3 py-2 text-sm outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11 pointer-coarse:items-center"
          :aria-label="t('servicePage.incidents.open', { claim: claim(incident) })"
        >
          <component
            :is="incidentSeverity(incident) === 'critical' ? OctagonAlert : AlertTriangle"
            :class="cn('mt-0.5 size-4 shrink-0 pointer-coarse:mt-0', incident.state === 'acknowledged' ? 'text-muted-foreground' : incidentSeverity(incident) === 'critical' ? 'text-destructive' : 'text-warning-text')"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1 [overflow-wrap:anywhere]">{{ claim(incident) }}</span>
          <span class="shrink-0 text-xs leading-5 tabular text-muted-foreground">{{ [incident.state === "acknowledged" ? t("servicePage.incidents.acknowledged") : "", since(incident)].filter(Boolean).join(" · ") }}</span>
        </RouterLink>
      </li>
    </ul>
  </section>
</template>
