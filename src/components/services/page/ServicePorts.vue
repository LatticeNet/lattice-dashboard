<script setup lang="ts">
/**
 * The service's ports and what stands in front of them: the rules of the
 * inbound firewall in the order they are tried, and the SSH gate. Ports with
 * one address and one answer are one row. What the rules are is what Lattice
 * has. Until the machine confirmed them, each sentence is about the rules and
 * not about the machine, which may still run the ones before. A firewall of the
 * provider is not visible at all.
 */
import { computed, ref, toRef } from "vue";
import { useI18n } from "vue-i18n";
import { ChevronDown } from "lucide-vue-next";

import type { ServiceFirewallRule, ServiceItem } from "@/lib/api";
import { formatCount } from "@/lib/format";
import { gapAfter } from "@/lib/textGap";
import { cn } from "@/lib/utils";

import { PLANNED_VERDICTS, isKnown, notVisible, portRows, portVerdict, sectionView, showsGate, type PortRow } from "../servicePageModel";
import { summarizePorts } from "../serviceRosterModel";
import NotVisible from "./NotVisible.vue";
import PageSection from "./PageSection.vue";
import SectionNote from "./SectionNote.vue";
import ServerCode from "./ServerCode.vue";
import SourceLabel from "./SourceLabel.vue";
import { FOLD_BUTTON } from "./foldButton";
import { useServicePageWords } from "./useServicePageWords";

const props = defineProps<{ item: ServiceItem; now: number }>();

const { t } = useI18n();
const words = useServicePageWords(toRef(props, "now"));

const service = computed(() => props.item.service);
const firewall = computed(() => props.item.firewall);
const firewallView = computed(() => sectionView(firewall.value, !!firewall.value?.listeners?.length));
const managed = computed(() => firewallView.value.state === "ok" && firewall.value?.managed === true);
/** The machine reported the table that these rules make. The server leaves the time out while a change is still on its way. */
const confirmed = computed(() => !!words.age(firewall.value?.confirmed_at));

const ROWS_SHOWN = 8;
const open = ref(false);
const rows = computed(() => portRows(service.value, firewall.value));
const folds = computed(() => rows.value.length > ROWS_SHOWN + 1);
const shown = computed(() => (folds.value && !open.value ? rows.value.slice(0, ROWS_SHOWN) : rows.value));
const verdictOf = (row: PortRow) => portVerdict(row, firewall.value ?? {});
function verdictText(row: PortRow): string {
  const { verdict } = verdictOf(row);
  return t(`servicePage.ports.${!confirmed.value && isKnown(PLANNED_VERDICTS, verdict) ? "plan." : ""}${verdict}`, row.ports.length);
}

const udpHigh = computed(() => summarizePorts(service.value.udp_high ?? [], Infinity).all.flatMap((group) => group.ports).join(", "));

/** The rules of a row say nothing of what no rule matches, so that is said once under them. */
const hasRules = computed(() => managed.value && rows.value.some((row) => row.firewall?.rules.length));
const rest = computed(() => {
  const key = firewall.value?.default === "drop" ? "restDrop" : firewall.value?.default === "accept" ? "restAccept" : "restUnknown";
  return confirmed.value ? `${t("servicePage.ports.ruleOrder")} ${t(`servicePage.ports.${key}`)}` : t(`servicePage.ports.plan.${key}`);
});

/** A default the console has no sentence for. */
const otherDefault = computed(() => (managed.value && firewall.value?.default !== "drop" && firewall.value?.default !== "accept" ? firewall.value?.default : undefined));

function confirmation(at: string | undefined): string {
  const age = words.age(at);
  return age ? t("servicePage.ports.confirmed", { age }) : t("servicePage.ports.notConfirmed");
}

function ruleText(rule: ServiceFirewallRule): string {
  const action = rule.action === "allow" || rule.action === "deny" ? t(`servicePage.ports.${rule.action}`) : rule.action;
  const ports = rule.ports?.join(", ");
  const any = rule.protocol === "any";
  const what = ports ? (any ? t("servicePage.ports.rulePorts", { ports }) : `${rule.protocol} ${ports}`) : any ? t("servicePage.ports.ruleAny") : t("servicePage.ports.ruleAll", { protocol: rule.protocol });
  const remote = rule.remote === "any" ? t("servicePage.ports.anywhere") : rule.remote === "withheld" ? t("servicePage.ports.withheld") : rule.remote;
  // Chinese sets a space beside an address or a protocol, and none between two of its own words.
  return t("servicePage.ports.rule", { action, what, remote }).replace(/(\p{Script=Han}) (?=\p{Script=Han})/gu, "$1");
}
const ruleOrigin = (rule: ServiceFirewallRule): string => [rule.group ? t("servicePage.ports.group", { name: rule.group.name || rule.group.id }) : "", rule.comment ?? ""].filter(Boolean).join(t("fleet.services.listJoin"));

const gate = computed(() => props.item.ssh_gate);
const gateView = computed(() => sectionView(gate.value, !!gate.value?.ports?.length));
</script>

<template>
  <PageSection :title="t('servicePage.ports.title')" data-section="ports">
    <p v-if="!rows.length && !udpHigh" class="text-muted-foreground">{{ t(service.exposure === "unknown" || service.truncated ? "servicePage.ports.unknown" : "servicePage.ports.none") }}</p>
    <ul v-else-if="rows.length" class="divide-y divide-border" data-testid="service-ports">
      <li v-for="row in shown" :key="row.key" class="grid gap-x-8 gap-y-1 py-2 first:pt-0 @4xl/service-page:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" data-place data-testid="service-port-row">
        <div class="min-w-0">
          <p class="font-mono tabular [overflow-wrap:anywhere]">
            <span class="text-muted-foreground">{{ row.address }}{{ row.ports.length ? ":" : "" }}</span>{{ row.ports.length > 1 ? " " : "" }}<span class="font-medium text-foreground">{{ row.ports.join(", ") }}</span>
          </p>
          <p v-if="row.reach" class="text-xs leading-5 text-muted-foreground">{{ t(`fleet.services.ports.reach.${row.reach}`) }}</p>
        </div>
        <div v-if="firewallView.state === 'ok'" class="min-w-0" :data-verdict="verdictOf(row).verdict">
          <p v-if="verdictOf(row).verdict === 'rules' && !confirmed" class="text-muted-foreground">{{ t("servicePage.ports.plan.rules") }}</p>
          <ol v-if="verdictOf(row).verdict === 'rules'" class="space-y-1" data-testid="service-rules">
            <li v-for="(rule, index) in row.firewall!.rules" :key="rule.id ?? index" class="[overflow-wrap:anywhere]" data-testid="service-rule">
              {{ ruleText(rule) }}
              <span v-if="ruleOrigin(rule)" class="block text-xs leading-5 text-muted-foreground">{{ ruleOrigin(rule) }}</span>
            </li>
          </ol>
          <p v-else-if="verdictOf(row).verdict !== 'notManaged'" class="text-muted-foreground">
            {{ verdictText(row) }}<template v-if="verdictOf(row).applies">{{ gapAfter(verdictText(row)) }}<ServerCode kind="state" :code="verdictOf(row).applies!" /></template><template v-if="verdictOf(row).reason">{{ verdictOf(row).applies ? " " : gapAfter(verdictText(row)) }}<ServerCode kind="reason" :code="verdictOf(row).reason!" /></template>
          </p>
        </div>
      </li>
    </ul>
    <button v-if="folds" type="button" :class="FOLD_BUTTON" :aria-expanded="open" data-testid="service-ports-all" @click="open = !open">
      {{ open ? t("servicePage.ports.showFewer", { n: ROWS_SHOWN }) : t("servicePage.ports.showAll", { n: formatCount(rows.length) }) }}
      <ChevronDown :class="cn('size-3.5 transition-transform', open && 'rotate-180')" aria-hidden="true" />
    </button>
    <p v-if="udpHigh" class="text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">{{ t("servicePage.ports.udpHigh", { ports: udpHigh }) }}</p>
    <p v-if="service.truncated && rows.length" class="text-xs leading-5 text-warning-text">{{ t("servicePage.ports.truncated") }}</p>

    <dl class="grid gap-x-4 gap-y-2 pt-1 @2xl/service-page:grid-cols-[9rem_minmax(0,1fr)]">
      <dt class="text-xs leading-5 text-muted-foreground">{{ t("servicePage.ports.firewall") }}</dt>
      <dd class="min-w-0 space-y-0.5" data-testid="service-firewall">
        <SectionNote :view="firewallView" :none="t('servicePage.ports.nothingOpen')" :now="now" />
        <template v-if="firewallView.state === 'ok'">
          <p v-if="!managed" class="text-muted-foreground">{{ t(firewall?.managed === false ? "servicePage.ports.notManaged" : "servicePage.ports.managedNotSaid") }}</p>
          <p v-if="hasRules">{{ rest }}</p>
          <p v-if="otherDefault" class="text-xs leading-5 text-muted-foreground"><ServerCode kind="rest" :code="otherDefault" /></p>
          <p v-if="managed" class="text-xs leading-5 text-muted-foreground"><SourceLabel :source="{ how: 'stated' }" :now="now" />{{ t("fleet.services.listJoin") }}{{ confirmation(firewall?.confirmed_at) }}</p>
        </template>
        <p v-if="firewallView.state === 'ok' && firewall?.other_tables?.length" class="text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]" data-testid="service-other-tables">
          {{ t("servicePage.ports.otherTables", { tables: firewall.other_tables.join(", ") }) }}<template v-if="managed">{{ t("servicePage.ports.otherTablesBlock") }}</template>
        </p>
        <NotVisible v-if="firewallView.state !== 'refused'" :codes="notVisible('firewall', firewall)" />
      </dd>
      <template v-if="showsGate(item)">
        <dt class="text-xs leading-5 text-muted-foreground">{{ t("servicePage.ports.gate") }}</dt>
        <dd class="min-w-0 space-y-0.5" data-testid="service-gate">
          <SectionNote :view="gateView" :none="t('servicePage.ports.gateNone')" :now="now" />
          <template v-if="gateView.state === 'ok'">
            <p>{{ t(gate!.confirmed_at ? "servicePage.ports.gated" : "servicePage.ports.gatedNot", { ports: gate!.ports!.join(", ") }, gate!.ports!.length) }}</p>
            <p class="text-xs leading-5 text-muted-foreground"><SourceLabel :source="{ how: gate!.how ?? 'stated' }" :now="now" /><template v-if="gate!.confirmed_at">{{ t("fleet.services.listJoin") }}{{ confirmation(gate!.confirmed_at) }}</template></p>
          </template>
        </dd>
      </template>
    </dl>
  </PageSection>
</template>
