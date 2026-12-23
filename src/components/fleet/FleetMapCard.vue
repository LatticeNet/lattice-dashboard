<script setup lang="ts">
/**
 * What the map says about the mark or the line under the pointer or the
 * keyboard focus (FleetMap, FleetGlobe): one node, a pile, the probe arc into
 * a place, or the VPN lines between two marks. A node's card names its main
 * services, each a link to its row on the node's page, so the pointer may go
 * onto it and Tab goes into it; the other cards let the pointer through. The
 * click on the mark opens the node's sheet, which holds everything that can
 * be done with it. On a touch screen the tap shows this card, and Open on it
 * opens the sheet.
 *
 *   ● edge-3
 *     Degraded for 35m
 *   Place      Los Angeles, US · approximate
 *   Network    Example Networks
 *   Agent      0.4.0
 *   Incidents  1 open
 *   relay-1    168 ms p50 · 2% loss, last hour
 *   VPN lines  12, with 5 machines
 *     relay-2                    3 out, 2 back · committed
 *     Show all 5
 *   Services   Web servers 1 (1 failed) · Proxies 2 · DNS 1
 *     nginx                                    Failed
 *     sing-box
 *     All 8 services
 *   Click to open
 *
 * The machine's VPN lines are listed by the machine at the other end, so what a
 * line's own card says can be read without a pointer.
 *
 * What a read whose newest try failed had to say is still here, with how old
 * it is (facts.lastGood).
 *
 * A location from a GeoIP lookup is a city's point at best, so it is
 * labelled approximate; one an operator set is labelled as theirs.
 */
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";

import { formatAge } from "@/lib/format";
import { describeNodeStatus, nodeStatus, nodeStatusSince } from "@/lib/nodeStatus";
import { cn } from "@/lib/utils";
import { serviceRowTarget } from "@/views/fleet/attentionModel";
import { healthOf } from "@/components/services/serviceRosterModel";
import type { Connection, MachineLink, MarkLink } from "@/views/fleet/mapLinksModel";
import { hasAnswer } from "@/views/fleet/mapReadsModel";
import { isBroken, servicesOf } from "@/views/fleet/mapServicesModel";
import { BAND_STYLE, formatLoss, formatMs } from "@/views/fleet/latencyModel";
import type { FleetMapFacts, FleetMapNode, LatencyFact } from "./fleetMapTypes";

import StatusDot from "@/components/common/StatusDot.vue";
import ServiceCoverageLine from "@/components/services/ServiceCoverageLine.vue";
import { Button } from "@/components/ui/button";

const props = defineProps<{
  /** node: one machine; pile: a cluster's members; arc: the members a probe arc ends at; link: the VPN lines between two marks. */
  mode: "node" | "pile" | "arc" | "link";
  /** Worst first. */
  nodes: readonly FleetMapNode[];
  place: string;
  facts?: FleetMapFacts;
  /** What a click does, said at the foot. */
  hint: string;
  /** Whom this machine has VPN lines with (mapLinksModel.connectionsOf), and the machines' names. */
  connections?: { rows: readonly Connection[]; nameOf: (id: string) => string };
  /** For mode link: the lines, the names of its two places, and the machines' names. */
  link?: { lines: MarkLink; from: string; to: string; nameOf: (id: string) => string };
  /** Shown by a tap: Open is a button on the card. */
  openable?: boolean;
}>();

const emit = defineEmits<{ open: [] }>();

const { t, te, locale } = useI18n();

const MAX_LISTED = 6;
const STATUS_TEXT: Record<string, string> = {
  success: "text-muted-foreground",
  warning: "text-warning-text",
  destructive: "text-destructive",
  muted: "text-muted-foreground",
};

const first = computed(() => props.nodes[0]);
const listed = computed(() => props.nodes.slice(0, MAX_LISTED));
const more = computed(() => Math.max(0, props.nodes.length - MAX_LISTED));
const down = computed(() => props.nodes.filter((node) => ["offline", "never_reported"].includes(nodeStatus(node))).length);

/** Every member's location came from a lookup, or some came from an operator. */
const operatorSet = computed(() => props.nodes.length > 0 && props.nodes.every((node) => node.geo?.source === "operator"));

function statusLine(node: FleetMapNode): string {
  const info = describeNodeStatus(node);
  const since = nodeStatusSince(node);
  const label = t(info.labelKey);
  if (!since) return label;
  return t("fleet.map.card.statusFor", { status: label, age: formatAge(Date.now() - Date.parse(since), locale.value) });
}

function statusTone(node: FleetMapNode): string {
  return STATUS_TEXT[describeNodeStatus(node).tone] ?? "text-muted-foreground";
}

const network = computed(() => {
  const geo = first.value?.geo;
  if (!geo) return "";
  const org = geo.as_org || geo.provider || "";
  return [geo.asn ? `AS${geo.asn}` : "", org].filter(Boolean).join(" ");
});

/** "last good 3m ago" for a read whose newest try failed, or "". */
function lastGood(read: "incidents" | "latency" | "services" | "lines"): string {
  const at = props.facts?.lastGood[read];
  return at === undefined ? "" : t("common.proof.lastGood", { age: formatAge(Date.now() - at, locale.value) });
}

const incidents = computed<{ text: string; tone: string } | undefined>(() => {
  const facts = props.facts;
  const node = first.value;
  if (!facts || !node || facts.incidentsState === "denied") return undefined;
  if (facts.incidentsState === "loading") return { text: t("fleet.map.card.reading"), tone: "text-muted-foreground" };
  if (facts.incidentsState === "failed") return { text: t("fleet.map.card.incidentsFailed"), tone: "text-muted-foreground" };
  const open = facts.incidents?.get(node.id) ?? 0;
  return open > 0
    ? { text: t("fleet.map.card.incidentsOpen", { n: open }, open), tone: "text-destructive" }
    : { text: t("fleet.map.card.incidentsNone"), tone: "text-muted-foreground" };
});

const sourceName = computed(() => props.facts?.latency?.sourceName ?? "");

/** One target's latency in words, or undefined where the console has nothing to say. */
function latencyText(fact: LatencyFact | undefined): { text: string; tone: string; swatch?: string } | undefined {
  const facts = props.facts;
  if (!facts || facts.latencyState === "denied" || facts.latencyState === "nosource") return undefined;
  if (facts.latencyState === "loading") return { text: t("fleet.map.card.reading"), tone: "text-muted-foreground" };
  if (facts.latencyState === "failed") return { text: t("fleet.map.card.latencyFailed"), tone: "text-muted-foreground" };
  if (!fact) return { text: t("fleet.map.card.latencyNotProbed"), tone: "text-muted-foreground" };
  switch (fact.kind) {
    case "measured": {
      const parts = [t("fleet.map.card.p50", { ms: formatMs(fact.p50Ms) })];
      if (fact.loss !== undefined) parts.push(t("fleet.map.card.loss", { loss: formatLoss(fact.loss) }));
      return { text: parts.join(" · "), tone: "text-popover-foreground", swatch: fact.band ? BAND_STYLE[fact.band].swatch : undefined };
    }
    case "failing":
      return { text: t("fleet.map.card.latencyFailing"), tone: "text-destructive" };
    case "unknown":
      return { text: t("fleet.map.card.latencyUnknown"), tone: "text-muted-foreground" };
    case "paused":
      return { text: t("fleet.map.card.latencyPaused"), tone: "text-muted-foreground" };
    case "notProbeable":
      return { text: t("fleet.map.card.latencyNotProbeable"), tone: "text-muted-foreground" };
    default:
      return undefined;
  }
}

const latency = computed(() => (first.value ? latencyText(props.facts?.latency?.readings.get(first.value.id)) : undefined));

/* -------------------------------- services -------------------------------- */

const services = computed(() => (first.value ? props.facts?.services?.get(first.value.id) : undefined));

/** Why there are no services to name, or undefined when there are. Nothing at all while the layer is switched off. */
const servicesNote = computed<string | undefined>(() => {
  switch (props.facts?.servicesState) {
    case "loading":
      return t("fleet.map.card.reading");
    case "failed":
      return t("fleet.map.card.servicesFailed");
    case "missing":
      return t("fleet.map.card.servicesMissing");
    case "ready":
    case "stale":
      if (!services.value) return t("fleet.map.card.servicesSilent");
      if (services.value.coverage.withheld.length) return t("orders.withheld.services");
      // An empty list says "none" only when it is known to be whole; else the coverage line says why it is empty.
      return services.value.total === 0 && services.value.coverage.complete ? t("fleet.map.card.servicesNone") : undefined;
    default:
      return undefined;
  }
});

function categoryLabel(category: string): string {
  const key = `fleet.services.category.names.${category}`;
  return te(key) ? t(key) : category;
}

const categories = computed(() =>
  (services.value?.categories ?? []).map(({ category, count, failed }) => ({
    category,
    failed: failed > 0,
    text: failed > 0 ? t("fleet.map.card.categoryFailed", { name: categoryLabel(category), n: count, failed }) : t("fleet.map.card.category", { name: categoryLabel(category), n: count }),
  })),
);

/** Services of a pile together: how many, how many of them failed, and whether every machine reports. */
const pileServices = computed(() => (props.facts?.services && hasAnswer(props.facts.servicesState) ? servicesOf(props.nodes.map((node) => node.id), props.facts.services) : undefined));

/* ---------------------------------- lines ---------------------------------- */

const PEERS_SHOWN = 4;
const allPeers = ref(false);
watch(() => first.value?.id, () => (allPeers.value = false));
const peers = computed(() => {
  const rows = props.connections?.rows ?? [];
  return { rows: allPeers.value ? rows : rows.slice(0, PEERS_SHOWN), machines: rows.length, lines: rows.reduce((sum, row) => sum + row.out + row.back, 0) };
});

/** "3 out, 2 back", or the one way there is. */
function waysOf(row: Connection): string {
  return [row.out ? t("fleet.map.links.out", { n: row.out }) : "", row.back ? t("fleet.map.links.back", { n: row.back }) : ""].filter(Boolean).join(", ");
}
/** How the server knows of the lines, and what is known to be wrong with them. */
function kindsOf(kinds: readonly (MachineLink["kind"] | undefined)[]): string {
  return kinds.filter((kind) => kind !== undefined).map((kind) => t(`fleet.map.links.kind.${kind}`)).join(", ");
}
function troubleOf(row: Pick<MachineLink, "failed" | "drifted">): string {
  return [row.failed ? t("fleet.map.links.routeFailed", { n: row.failed }) : "", row.drifted ? t("fleet.map.links.routeDrifted", { n: row.drifted }) : ""].filter(Boolean).join(", ");
}

const LINK_SHOWN = 5;
const linkRows = computed(() => (props.link ? props.link.lines.pairs.slice(0, LINK_SHOWN) : []));

/** The listed members, each with its latency on an arc's card. */
const rows = computed(() =>
  listed.value.map((node) => ({ node, latency: props.mode === "arc" ? latencyText(props.facts?.latency?.readings.get(node.id)) : undefined })),
);
</script>

<template>
  <div
    :class="cn('w-72 overflow-y-auto rounded-md border border-border bg-popover text-xs text-popover-foreground shadow-lg', mode !== 'node' && !openable && 'pointer-events-none')"
    :role="mode === 'node' ? 'group' : 'tooltip'"
    :aria-label="mode === 'node' ? first?.name || first?.id : undefined"
    data-testid="fleet-map-card"
    :data-mode="mode"
  >
    <!-- The lines between two marks. -->
    <template v-if="mode === 'link' && link">
      <div class="border-b border-border px-3 py-2">
        <p class="text-[13px] font-medium break-words">{{ $t('fleet.map.links.between', { from: link.from, to: link.to }) }}</p>
        <p class="mt-0.5 text-muted-foreground">
          {{ $t('fleet.map.links.count', { n: link.lines.forward + link.lines.back }, link.lines.forward + link.lines.back) }}<template v-if="link.lines.forward && link.lines.back">, {{ $t('fleet.map.links.directions', { forward: link.lines.forward, back: link.lines.back }) }}</template>
        </p>
      </div>
      <ul class="space-y-1 px-3 py-2">
        <li v-for="pair in linkRows" :key="`${pair.fromNodeId}-${pair.toNodeId}`" class="flex min-w-0 items-baseline gap-2">
          <span class="min-w-0 flex-1 font-mono break-words">{{ link.nameOf(pair.fromNodeId) }} → {{ link.nameOf(pair.toNodeId) }}</span>
          <span class="shrink-0 text-muted-foreground">{{ kindsOf([pair.kind]) }}</span>
          <span class="shrink-0 font-mono tabular text-muted-foreground">{{ pair.lineCount }}</span>
          <span v-if="troubleOf(pair)" class="shrink-0 text-destructive">{{ troubleOf(pair) }}</span>
        </li>
        <li v-if="link.lines.pairs.length > linkRows.length" class="text-muted-foreground">{{ $t('fleet.map.card.more', { n: link.lines.pairs.length - linkRows.length }) }}</li>
        <li v-if="lastGood('lines')" class="text-warning-text">{{ lastGood('lines') }}</li>
      </ul>
    </template>

    <!-- One node. -->
    <template v-else-if="mode === 'node' && first">
      <div class="flex items-start gap-2 border-b border-border px-3 py-2">
        <StatusDot class="mt-1.5" :status="describeNodeStatus(first).health" :pulse="false" />
        <div class="min-w-0">
          <p class="truncate font-mono text-[13px] font-medium" :title="first.name || first.id">{{ first.name || first.id }}</p>
          <p :class="cn('mt-0.5', statusTone(first))">{{ statusLine(first) }}</p>
        </div>
      </div>
      <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 px-3 py-2">
        <dt class="text-muted-foreground">{{ $t('fleet.map.card.place') }}</dt>
        <dd class="min-w-0">
          <span class="block truncate">{{ place || $t('fleet.map.cluster.somewhere') }}</span>
          <span class="block truncate text-muted-foreground">{{ operatorSet ? $t('fleet.map.card.operatorSet') : $t('fleet.map.card.approximate') }}</span>
        </dd>
        <template v-if="network">
          <dt class="text-muted-foreground">{{ $t('fleet.map.card.network') }}</dt>
          <dd class="min-w-0 truncate">{{ network }}</dd>
        </template>
        <dt class="text-muted-foreground">{{ $t('fleet.map.card.agent') }}</dt>
        <dd class="min-w-0 truncate font-mono">{{ first.agent_version || $t('fleet.map.card.noAgent') }}</dd>
        <template v-if="incidents">
          <dt class="text-muted-foreground">{{ $t('fleet.map.card.incidents') }}</dt>
          <dd :class="cn('min-w-0', incidents.tone)">{{ incidents.text }}<span v-if="lastGood('incidents')" class="block text-warning-text">{{ lastGood('incidents') }}</span></dd>
        </template>
        <template v-if="latency">
          <dt class="max-w-24 truncate font-mono text-muted-foreground" :title="sourceName">{{ sourceName || $t('fleet.map.card.latency') }}</dt>
          <dd :class="cn('flex min-w-0 items-center gap-1.5', latency.tone)">
            <span v-if="latency.swatch" :class="cn('size-2 shrink-0 rounded-full', latency.swatch)" aria-hidden="true" />
            <span>{{ latency.text }}<span v-if="lastGood('latency')" class="block text-warning-text">{{ lastGood('latency') }}</span></span>
          </dd>
        </template>
      </dl>
      <section v-if="peers.machines" class="border-t border-border px-3 py-2" :aria-label="$t('fleet.map.card.lines')" data-testid="map-card-lines">
        <p><span class="text-muted-foreground">{{ $t('fleet.map.card.lines') }}</span> {{ $t('fleet.map.card.linesTo', { n: peers.lines, machines: peers.machines }, peers.machines) }}</p>
        <p v-if="lastGood('lines')" class="text-warning-text">{{ lastGood('lines') }}</p>
        <ul class="mt-1 space-y-1">
          <li v-for="row in peers.rows" :key="row.nodeId" class="min-w-0">
            <span class="block truncate font-mono" :title="connections?.nameOf(row.nodeId)">{{ connections?.nameOf(row.nodeId) }}</span>
            <span class="block text-muted-foreground">{{ waysOf(row) }}<template v-if="row.kinds.length"> · {{ kindsOf(row.kinds) }}</template><template v-if="troubleOf(row)"> · <span class="text-destructive">{{ troubleOf(row) }}</span></template></span>
          </li>
        </ul>
        <button
          v-if="peers.machines > PEERS_SHOWN"
          type="button"
          class="mt-1 inline-flex items-center rounded-sm text-muted-foreground underline decoration-dotted underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          :aria-expanded="allPeers"
          @click="allPeers = !allPeers"
        >
          {{ allPeers ? $t('fleet.map.card.fewerPeers') : $t('fleet.map.card.allPeers', { n: peers.machines }) }}
        </button>
      </section>
      <section v-if="servicesNote || services" class="border-t border-border px-3 py-2" :aria-label="$t('fleet.map.card.services')" data-testid="map-card-services">
        <p v-if="lastGood('services')" class="mb-1 text-warning-text">{{ $t('fleet.map.reads.of', { what: $t('fleet.map.card.services'), age: lastGood('services') }) }}</p>
        <p v-if="servicesNote" class="text-muted-foreground"><span class="text-popover-foreground">{{ $t('fleet.map.card.services') }}</span> · {{ servicesNote }}</p>
        <template v-else-if="services">
          <ServiceCoverageLine v-if="!services.coverage.complete" class="mb-1" scope="node" :coverage="services.coverage" :confined="false" :now="Date.now()" />
          <p v-if="categories.length" class="leading-5 text-muted-foreground">
            <template v-for="(entry, index) in categories" :key="entry.category"><span v-if="index" aria-hidden="true"> · </span><span :class="entry.failed ? 'text-destructive' : undefined">{{ entry.text }}</span></template>
          </p>
          <ul class="mt-1">
            <li v-for="service in services.main" :key="service.id">
              <RouterLink
                :to="serviceRowTarget(service.node_id, service.id)"
                class="flex min-w-0 items-baseline gap-2 rounded-sm py-0.5 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 pointer-coarse:items-center"
              >
                <span class="min-w-0 flex-1 truncate" :title="service.title || service.name">{{ service.title || service.name }}</span>
                <span v-if="healthOf(service.health) !== 'running'" :class="cn('shrink-0', isBroken(service) ? 'text-destructive' : 'text-muted-foreground')">{{ $t(`fleet.services.health.${healthOf(service.health)}`) }}</span>
              </RouterLink>
            </li>
          </ul>
          <RouterLink
            v-if="services.more > 0"
            :to="{ name: 'node-detail', params: { id: first.id }, query: { view: 'services' } }"
            class="mt-0.5 inline-flex items-center rounded-sm text-muted-foreground underline decoration-dotted underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          >
            {{ $t('fleet.map.card.allServices', { n: services.total }) }}
          </RouterLink>
        </template>
      </section>
    </template>

    <!-- A pile, or the members an arc ends at. -->
    <template v-else>
      <div class="border-b border-border px-3 py-2">
        <p class="truncate text-[13px] font-medium">
          <template v-if="mode === 'arc'"><span class="font-mono">{{ sourceName }}</span> → </template>{{
            mode === 'arc' ? place || $t('fleet.map.cluster.somewhere') : $t('fleet.map.cluster.many', { n: nodes.length, place: place || $t('fleet.map.cluster.somewhere') })
          }}
        </p>
        <p class="mt-0.5 text-muted-foreground">
          {{ operatorSet ? $t('fleet.map.card.operatorSet') : $t('fleet.map.card.approximate') }}<template v-if="down"> · <span class="text-destructive">{{ $t('fleet.map.cluster.down', { n: down }) }}</span></template>
        </p>
        <p v-if="mode === 'pile' && pileServices?.machines" class="mt-0.5 text-muted-foreground">
          {{ $t('fleet.map.card.pileServices', { n: pileServices.total }, pileServices.total) }}<template v-if="pileServices.failed"> · <span class="text-destructive">{{ $t('fleet.map.card.failed', { n: pileServices.failed }) }}</span></template>
        </p>
        <template v-if="mode === 'pile' && pileServices">
          <p v-if="!pileServices.complete" class="mt-0.5 text-warning-text">
            {{ $t('fleet.services.coverage.reporting', { reporting: pileServices.reporting, machines: pileServices.machines }) }}
          </p>
          <p v-if="pileServices.withheld" class="mt-0.5 text-muted-foreground" data-withheld>{{ $t('orders.withheld.servicesFleet', { n: pileServices.withheld }, pileServices.withheld) }}</p>
          <p v-if="pileServices.cut" class="mt-0.5 text-warning-text">{{ $t('fleet.services.coverage.cut', { n: pileServices.cut }, pileServices.cut) }}</p>
          <p v-if="lastGood('services')" class="mt-0.5 text-warning-text">{{ $t('fleet.map.reads.of', { what: $t('fleet.map.card.services'), age: lastGood('services') }) }}</p>
        </template>
        <p v-if="mode === 'arc' && lastGood('latency')" class="mt-0.5 text-warning-text">{{ lastGood('latency') }}</p>
      </div>
      <ul class="space-y-1 px-3 py-2">
        <li v-for="row in rows" :key="row.node.id" class="flex min-w-0 items-center gap-2">
          <StatusDot :status="describeNodeStatus(row.node).health" :pulse="false" />
          <span class="min-w-0 flex-1 truncate font-mono">{{ row.node.name || row.node.id }}</span>
          <span v-if="row.latency" :class="cn('flex shrink-0 items-center gap-1', row.latency.tone)">
            <span v-if="row.latency.swatch" :class="cn('size-1.5 rounded-full', row.latency.swatch)" aria-hidden="true" />
            {{ row.latency.text }}
          </span>
          <span v-else-if="mode !== 'arc' && nodeStatus(row.node) !== 'online'" :class="cn('shrink-0', statusTone(row.node))">{{ $t(describeNodeStatus(row.node).labelKey) }}</span>
        </li>
        <li v-if="more" class="text-muted-foreground">{{ $t('fleet.map.card.more', { n: more }) }}</li>
      </ul>
    </template>

    <div v-if="openable" class="border-t border-border p-2">
      <Button variant="outline" size="sm" type="button" class="w-full pointer-coarse:h-11" @click="emit('open')">{{ hint }}</Button>
    </div>
    <p v-else class="border-t border-border px-3 py-1.5 text-muted-foreground">{{ hint }}</p>
  </div>
</template>
