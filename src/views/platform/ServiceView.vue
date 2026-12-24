<script setup lang="ts">
/**
 * One service (design 35, slice S4): what it is, how it is reached, what
 * protects it, what it costs, and whether it is as it was left.
 *
 *   Bark                                        [See and accept the change] [...]
 *   bark-server.service on edge-02
 *   Running for 41d · signed 23 Dec · reported 40s ago
 *   ! open incidents, one line each
 *   HOW IT IS REACHED      the path, which is the page's lead
 *   WHAT IT REACHES
 *   Ports and protection | Certificates | Signed | Checks | Machine and cost
 *
 * One request fills the page, and it reads itself again as the list does. Each
 * section says for itself whether it is known, known to be empty, not known or
 * not for this account (servicePageModel), so one missing part never empties
 * the page.
 *
 * What differs from its signature moves up under the incidents. Where that
 * section stands is settled when the page opens and after the operator's own
 * decision, not by a read in between: sections that change places take the
 * focus with them. The header says at once that something changed.
 *
 * A server from before S4 has no such page. The first answer says so, and the
 * page gives way to the service's row in the list (serviceRoutes).
 *
 * A later 404 says that the service is gone or that this account lost it, and
 * not which. What was read stays, dimmed, and nothing is signed on it until a
 * read lands again.
 */
import { computed, nextTick, onScopeDispose, ref, shallowRef, watch, type Component } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { useNow } from "@vueuse/core";
import { Archive, Diff, FileText, FlaskConical, Globe, List, PenLine, RefreshCw, SearchX, Trash2, TriangleAlert, Undo2 } from "lucide-vue-next";

import { ApiError, api, type FleetService, type ServiceItem } from "@/lib/api";
import { useAsyncData } from "@/composables/useAsyncData";
import { useKeptPlace } from "@/composables/useKeptPlace";
import { useOwnedRoute } from "@/composables/useOwnedRoute";
import { useProof } from "@/composables/useProof";
import { useObjectTitle } from "@/layout/useObjectTitle";
import { toast } from "@/lib/toast";
import { joinTexts } from "@/lib/textGap";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth";
import { serviceListTarget, serviceMarks } from "@/views/fleet/attentionModel";

import ConfirmDialog from "@/components/common/ConfirmDialog.vue";
import EmptyState from "@/components/common/EmptyState.vue";
import PageHeader from "@/components/common/PageHeader.vue";
import ProofLine, { type ProofSegment } from "@/components/common/ProofLine.vue";
import RowMenu, { type RowMenuItem } from "@/components/common/RowMenu.vue";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import ServiceCertificates from "@/components/services/page/ServiceCertificates.vue";
import ServiceChecks from "@/components/services/page/ServiceChecks.vue";
import ServiceIncidents from "@/components/services/page/ServiceIncidents.vue";
import ServiceMachineCost from "@/components/services/page/ServiceMachineCost.vue";
import ServicePorts from "@/components/services/page/ServicePorts.vue";
import ServicePublishDialog from "@/components/services/page/ServicePublishDialog.vue";
import ServiceReached from "@/components/services/page/ServiceReached.vue";
import ServiceReaches from "@/components/services/page/ServiceReaches.vue";
import ServiceSignature from "@/components/services/page/ServiceSignature.vue";
import ServiceTrialDialog from "@/components/services/page/ServiceTrialDialog.vue";
import ServiceTrialStrip from "@/components/services/page/ServiceTrialStrip.vue";
import { TEXT_LINK } from "@/components/services/page/foldButton";
import { useServicePageWords } from "@/components/services/page/useServicePageWords";
import ServiceReviewDialog from "@/components/services/ServiceReviewDialog.vue";
import { mainAction, rowActions, type LedgerAction } from "@/components/services/serviceBalanceModel";
import { asksDecision, coverageRows, showsCertificates } from "@/components/services/servicePageModel";
import { isGone, offBalance, summarizeCoverage } from "@/components/services/serviceRosterModel";
import { canTrialService, defaultLoopbackPort, resolveServiceUnit } from "@/components/services/serviceTrialModel";
import { SERVICES_PATH, isRouteMissing, noteNoServicePages, serviceIdOf, servicePagesHere } from "@/components/services/serviceRoutes";
import { useServiceRowView } from "@/components/services/useServiceRowView";
import { useSigningWords } from "@/components/services/useSigningWords";
import { SERVICE_POLL_MS } from "@/components/services/useServiceReport";

const route = useRoute();
const router = useRouter();
const owned = useOwnedRoute();
const auth = useAuthStore();
const { t } = useI18n();
const signing = useSigningWords();

// The layout draws a page anew for every path, so the id is the page's for good.
const id = serviceIdOf(route.params);

/* ----------------------------------- read ---------------------------------- */

let again = false;
/** The server answered that there is no such service for this account. It is not asked again every half minute, only by the button. */
const gone = shallowRef<Error>();
const read = useAsyncData<ServiceItem>(
  (signal) => {
    const fresh = again;
    again = false;
    if (gone.value && !fresh) return Promise.reject(gone.value);
    return api.services.item(id, { signal, fresh });
  },
  { immediate: servicePagesHere.value, pollInterval: servicePagesHere.value ? SERVICE_POLL_MS : 0 },
);
let left = false;
onScopeDispose(() => (left = true));
/** A decision can end after the page was left, and nobody is there to read for. */
function readAgain(): Promise<void> {
  if (left || !owned.owns()) return Promise.resolve();
  again = true;
  return read.refresh();
}

/** The service's row in the list of its machine takes the page's place, in the history too. */
function giveWay(): void {
  read.stop();
  if (owned.owns()) void router.replace(serviceListTarget(String(route.params.node), id));
}
if (!servicePagesHere.value) giveWay();
watch(read.error, (error) => {
  if (isRouteMissing(error)) {
    noteNoServicePages();
    giveWay();
  } else if (error instanceof ApiError && error.status === 404) gone.value = error;
});
watch(read.data, () => (gone.value = undefined));

const item = computed(() => read.data.value);
const service = computed(() => item.value?.service);
/** The server's time of the answer: every age on the page is counted to it, whatever the clock here says. */
const now = computed(() => {
  const at = Date.parse(item.value?.as_of ?? "");
  return Number.isNaN(at) ? (read.lastUpdated.value ?? Date.now()) : at;
});

const root = ref<HTMLElement | null>(null);
useKeptPlace(root, read.data);

/* ---------------------------------- header --------------------------------- */

const words = useServicePageWords(now);
const marks = computed(() => serviceMarks(item.value?.incidents?.items ?? []));
const { view: viewOf, supervisorLabel } = useServiceRowView({
  now,
  marks,
  unexpectedOn: (row) => marks.value.get(row.id)?.find((mark) => mark.unexpected !== undefined)?.unexpected,
});
const row = computed(() => service.value && viewOf(service.value));
const name = computed(() => (service.value ? service.value.title || service.value.name : ""));
useObjectTitle(() => name.value);
/** What the machine calls it, when the title does not say it. */
const ownName = computed(() => {
  const own = service.value ? signing.serviceName(service.value) : "";
  return own.toLowerCase() === name.value.toLowerCase() ? "" : own;
});

/** The header has one age, the machine's report. The page's own is said only when a read failed or is late. */
const readProof = useProof(read);
const proof = computed(() => {
  const { state } = readProof.value;
  if (state === "observed" || state === "refreshing") return { ...readProof.value, state: "idle" as const };
  // "service not found" is told in words under the line; any other failure only there.
  return { ...readProof.value, reasonSaid: !!gone.value && read.error.value === gone.value };
});
/** That age runs on between two reads: nothing beside it says how old the answer is. */
const clock = useNow({ interval: 1000 });
const liveNowMs = computed(() => now.value + Math.max(0, clock.value.getTime() - (read.lastUpdated.value ?? Infinity)));
const { age: ageByNow } = useServicePageWords(liveNowMs);
/** The worst that is true of the machine's report: every section below rests on it. */
const reportNote = computed((): string => {
  const { silent, cut, withheld } = summarizeCoverage(item.value ? coverageRows(item.value) : []);
  const gap = [...silent, ...cut, ...withheld][0]?.gaps[0];
  if (!gap) return "";
  if (gap.kind === "withheld") return t("orders.withheld.services");
  if (gap.kind !== "stale") return t(`servicePage.report.${gap.kind}`);
  const age = words.age(gap.observedAt);
  if (!age) return t("servicePage.report.staleBare");
  return t(gap.source === "containers" ? "servicePage.report.staleContainers" : "servicePage.report.stale", { age });
});
const segments = computed((): ProofSegment[] => {
  const current = service.value;
  const view = row.value;
  if (!current || !view) return [];
  const out: ProofSegment[] = [];
  if (!view.signing || view.broken) {
    const tone = view.broken ? (view.health === "failed" ? "destructive" : "warning") : view.state.short ? "warning" : "default";
    out.push({ key: "state", text: [view.state.primary, view.state.secondary].filter(Boolean).join(t("fleet.services.listJoin")), tone });
  }
  if (view.signing) {
    const { text, more, detail } = view.signing;
    out.push({ key: "signing", text: more ? `${text} ${t("fleet.services.signing.more", { n: more })}` : text, tone: "warning" });
    if (detail) out.push({ key: "detail", text: detail });
  }
  const signed = current.declaration;
  if (signed?.state === "declared" && !offBalance(current)) out.push({ key: "signed", text: t("fleet.services.signing.line.goneSigned", { date: signing.day(signed.signed_at) }) });
  else if (current.balance === "undeclared") out.push({ key: "signed", text: t("fleet.services.signing.balance.undeclared") });
  // Of a service that is gone, that is when its machine sent the list without it, and the line above says so.
  const age = isGone(current) || view.health === "unknown" ? "" : ageByNow(current.observed_at);
  if (age) out.push({ key: "reported", text: t("servicePage.reported", { age }) });
  return out;
});

/* --------------------------------- signing --------------------------------- */

const maySign = computed(() => !!service.value?.balance && !gone.value && auth.can("workload:admin"));
const mayProposeService = computed(() => !gone.value && auth.can("service:write"));
const mayProposePublish = computed(
  () => mayProposeService.value && (auth.can("dns:admin") || auth.can("ddns:admin")),
);
const eligibleForTrial = computed(() => mayProposeService.value && canTrialService(service.value));
const eligibleForPublish = computed(
  () => !!service.value && !isGone(service.value) && mayProposePublish.value,
);
const main = computed((): LedgerAction => (service.value && maySign.value ? mainAction(service.value, true) : "view"));
/** Whether the signature stands under the incidents, settled as the comment at the top says. */
const signedFirst = ref(false);
let settled = false;
watch(service, (current) => {
  if (!current || settled) return;
  settled = true;
  signedFirst.value = asksDecision(current);
}, { flush: "sync" });

const ACTION_ICON: Record<LedgerAction | "undeclare", Component> = { sign: PenLine, accept: Diff, signAgain: Undo2, retire: Archive, view: FileText, undeclare: Trash2 };
const menu = computed((): RowMenuItem[] => {
  const current = service.value;
  if (!current) return [];
  const actions = maySign.value ? rowActions(current) : current.declaration ? [{ action: "view" as const, blocked: undefined }] : [];
  const proposals: RowMenuItem[] = [];
  if (eligibleForTrial.value) {
    proposals.push({
      key: "trial",
      label: t("servicePage.actions.trialUpdate"),
      icon: FlaskConical,
      run: () => openTrialDialog(),
    });
  }
  if (eligibleForPublish.value) {
    proposals.push({
      key: "publish",
      label: t("servicePage.actions.publishDomain"),
      icon: Globe,
      run: () => openPublishDialog(),
    });
  }
  return [
    ...actions.map(({ action, blocked }): RowMenuItem => ({
      key: action,
      label: t(`fleet.services.signing.action.${action}`),
      icon: ACTION_ICON[action],
      disabled: !!blocked,
      reason: blocked && signing.blocked(blocked),
      run: () => (action === "undeclare" ? askUndeclare() : review(action)),
    })),
    ...proposals,
    { key: "list", label: t("servicePage.actions.inList"), icon: List, to: words.listTarget(current.id) },
  ];
});

let opener: HTMLElement | null = null;
function rememberOpener(): void {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
}
/** What opened the dialog, or the page's menu when that went away with the decision. */
function returnFocus(): HTMLElement | null {
  if (opener?.isConnected && opener !== document.body) return opener;
  return root.value?.querySelector<HTMLElement>("[data-testid=row-menu]") ?? null;
}

/** The row as it was when the dialog opened: the page goes on reading behind it. */
const reviewed = shallowRef<{ row: FleetService; action: LedgerAction } | null>(null);
const reviewOpen = ref(false);
function review(action: LedgerAction): void {
  if (!service.value) return;
  rememberOpener();
  reviewed.value = { row: service.value, action };
  reviewOpen.value = true;
}
/** Somebody changed the signature while the dialog was open: a new decision on the row as it is now. */
function reviewAgain(current: FleetService): void {
  reviewed.value = { row: current, action: mainAction(current, maySign.value) };
  void readAgain();
}
/** The next answer settles anew where the signature stands, and may take the focused control with it. */
async function afterDecision(): Promise<void> {
  settled = false;
  await readAgain();
  await nextTick();
  if (left) return;
  if (document.activeElement === document.body) returnFocus()?.focus({ preventScroll: true });
}

const undeclareOpen = ref(false);
const undeclaring = ref(false);
const trialDialogOpen = ref(false);
const publishDialogOpen = ref(false);

function openTrialDialog(): void {
  if (!eligibleForTrial.value) return;
  rememberOpener();
  trialDialogOpen.value = true;
}

function openPublishDialog(): void {
  if (!eligibleForPublish.value) return;
  rememberOpener();
  publishDialogOpen.value = true;
}

// A decision that is still open was about a service that this account no longer has.
watch(gone, (now) => {
  if (!now) return;
  undeclareOpen.value = false;
  trialDialogOpen.value = false;
  publishDialogOpen.value = false;
  if (reviewed.value?.action !== "view") reviewOpen.value = false;
});
function askUndeclare(): void {
  rememberOpener();
  undeclareOpen.value = true;
}
async function confirmUndeclare(): Promise<void> {
  const current = service.value;
  if (!current) return;
  undeclaring.value = true;
  try {
    await api.services.undeclare(current.id);
    undeclareOpen.value = false;
    toast.success(t("fleet.services.signing.done.undeclare", { name: signing.serviceName(current) }));
    void afterDecision();
  } catch (error) {
    toast.error(signing.failed(error));
  } finally {
    undeclaring.value = false;
  }
}
</script>

<template>
  <div ref="root" class="@container/service-page px-4 py-6 [overflow-anchor:none] sm:px-6" data-testid="service-page" :data-service="service?.id">
    <template v-if="item && service">
      <div class="space-y-6">
        <!-- A long title wraps beside the actions, which stay at the top right. Only where it would have less than 12rem do they take the next line. -->
        <PageHeader :title="name" class="items-start [&>div]:ms-auto [&_h1]:min-w-48 [&_h1]:basis-0 [&_h1]:[overflow-wrap:anywhere]">
          <template #actions>
            <Button v-if="main !== 'view'" :variant="asksDecision(service) ? 'default' : 'outline'" size="sm" type="button" data-testid="service-main-action" @click="review(main)">
              <component :is="ACTION_ICON[main]" aria-hidden="true" />
              {{ t(`fleet.services.signing.action.${main}`) }}
            </Button>
            <RowMenu :name="name" :items="menu" />
          </template>
          <template #description>
            <p class="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
              <span v-if="ownName" class="min-w-0 font-mono text-foreground [overflow-wrap:anywhere]">{{ ownName }}</span>
              <span>{{ supervisorLabel(service) }}</span>
              <span class="min-w-0">{{ t("servicePage.on") }} <RouterLink :to="words.machineTarget(service.node_id)" :class="TEXT_LINK">{{ service.node_name || service.node_id }}</RouterLink></span>
            </p>
            <ProofLine v-bind="proof" :segments="segments" @retry="readAgain" />
            <p v-if="reportNote" class="flex items-start gap-1.5 text-sm text-warning-text" data-testid="service-report-note">
              <TriangleAlert class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span class="min-w-0">{{ reportNote }}</span>
            </p>
            <p v-if="gone" class="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-warning-text" role="status" data-testid="service-gone">
              <span class="min-w-0 max-w-prose">
                <span class="block font-medium">{{ t("servicePage.missing.title") }}</span>
                <span class="block">{{ joinTexts(t("servicePage.missing.text"), t("servicePage.missing.now")) }}</span>
              </span>
              <Button variant="outline" size="sm" type="button" @click="readAgain">{{ t("servicePage.actions.readAgain") }}</Button>
            </p>
          </template>
        </PageHeader>

        <ServiceTrialStrip
          v-if="service.trial"
          :service-id="service.id"
          :service-name="name"
          :trial="service.trial"
          :now-ms="liveNowMs"
          :can-write="mayProposeService"
          @proposed="() => void readAgain()"
        />

        <div :class="cn('space-y-6', gone && 'opacity-70')" :data-outdated="!!gone || undefined" data-testid="service-sections">
          <ServiceIncidents :incidents="item.incidents" :checks="item.checks" :now="now" />
          <ServiceSignature v-if="signedFirst" :service="service" @review="review" />
          <ServiceReached :reached="item.reached_by" :service="service" :now="now" />
          <ServiceReaches :reaches="item.reaches" :now="now" />
          <ServicePorts :item="item" :now="now" />
          <ServiceCertificates v-if="showsCertificates(item)" :item="item" :now="now" />
          <!-- Down here the button of the header is off screen, so the section has its own. -->
          <ServiceSignature v-if="!signedFirst" :service="service" :action="main" @review="review" />
          <ServiceChecks :checks="item.checks" :now="now" />
          <ServiceMachineCost :item="item" :now="now" />
        </div>
      </div>
    </template>

    <h1 v-if="!item" class="sr-only">{{ t("nav.items.service-detail") }}</h1>
    <EmptyState v-if="!item && gone" :icon="SearchX" :title="t('servicePage.missing.title')" :description="t('servicePage.missing.text')" data-testid="service-missing">
      <div class="flex flex-wrap justify-center gap-2">
        <Button variant="outline" size="sm" as-child><RouterLink :to="SERVICES_PATH">{{ t("servicePage.actions.toList") }}</RouterLink></Button>
        <Button variant="ghost" size="sm" type="button" @click="readAgain">{{ t("servicePage.actions.readAgain") }}</Button>
      </div>
    </EmptyState>

    <EmptyState v-else-if="!item && read.error.value && !isRouteMissing(read.error.value)" :icon="RefreshCw" :title="t('servicePage.failed.title')" :description="read.error.value.message" data-testid="service-failed">
      <Button variant="outline" size="sm" type="button" :disabled="read.loading.value" @click="readAgain">{{ t("common.actions.retry") }}</Button>
    </EmptyState>

    <div v-else-if="!item" class="space-y-6" role="status" :aria-label="t('servicePage.loading')" data-testid="service-loading">
      <div class="space-y-2">
        <Skeleton class="h-8 w-56 max-w-full" />
        <Skeleton class="h-5 w-80 max-w-full" />
      </div>
      <Skeleton class="h-24 w-full" />
      <Skeleton class="h-40 w-full" />
    </div>

    <ServiceReviewDialog v-model:open="reviewOpen" :row="reviewed?.row ?? null" :action="reviewed?.action ?? 'view'" :return-focus="returnFocus" @done="afterDecision" @reopen="reviewAgain" />
    <ConfirmDialog
      v-if="service"
      v-model:open="undeclareOpen"
      variant="default"
      :title="t('fleet.services.signing.undeclare.title', { name: signing.serviceName(service) })"
      :description="t('fleet.services.signing.undeclare.description', { machine: service.node_name || service.node_id })"
      :confirm-label="t('fleet.services.signing.undeclare.confirm')"
      :pending="undeclaring"
      :return-focus="returnFocus"
      @confirm="confirmUndeclare"
    />
    <ServiceTrialDialog
      v-if="service"
      v-model:open="trialDialogOpen"
      :node-id="service.node_id"
      :node-name="service.node_name"
      :initial-unit="resolveServiceUnit(service)"
      lock-unit
      initial-mode="dropin"
      :initial-check-port="defaultLoopbackPort(service)"
      :return-focus="returnFocus"
      @proposed="() => void readAgain()"
    />
    <ServicePublishDialog
      v-model:open="publishDialogOpen"
      :service="service ?? null"
      :return-focus="returnFocus"
      @proposed="() => void readAgain()"
    />
  </div>
</template>
