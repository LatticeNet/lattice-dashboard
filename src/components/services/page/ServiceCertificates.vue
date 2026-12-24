<script setup lang="ts">
/** The certificates the service was seen with, its own or the one a front in the path presents for it. */
import { computed, toRef } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";

import type { ServiceCertificate, ServiceItem } from "@/lib/api";
import { formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";

import { certificateLeft, keyed, sectionView } from "../servicePageModel";
import { useSigningWords } from "../useSigningWords";
import PageSection from "./PageSection.vue";
import SectionNote from "./SectionNote.vue";
import SourceLabel from "./SourceLabel.vue";
import { TEXT_LINK } from "./foldButton";
import { useServicePageWords } from "./useServicePageWords";

const props = defineProps<{ item: ServiceItem; now: number }>();

const { t } = useI18n();
const signing = useSigningWords();
const words = useServicePageWords(toRef(props, "now"));

const items = computed(() => props.item.certificates?.items ?? []);
const view = computed(() => sectionView(props.item.certificates, items.value.length > 0));

const INK = { destructive: "font-medium text-destructive", warning: "font-medium text-warning-text", default: "" } as const;
function expiry(certificate: ServiceCertificate): { text: string; ink: string } {
  const left = certificateLeft(certificate, props.now);
  if (!left) return { text: t("servicePage.certificates.expiryUnknown"), ink: "" };
  const date = signing.day(certificate.not_after);
  const key = left.expired ? "expired" : "expires";
  const text = left.days === 0 ? t(`servicePage.certificates.${key}Now`, { date }) : t(`servicePage.certificates.${key}`, { date, n: formatCount(left.days) }, left.days);
  return { text, ink: INK[left.tone] };
}

function renewal({ renewal: known }: ServiceCertificate): string {
  const manager = known?.manager;
  if (known?.scheduled === undefined) return manager ? t("servicePage.certificates.renewedMaybe", { manager }) : t("servicePage.certificates.renewalUnknown");
  if (known.scheduled) return manager ? t("servicePage.certificates.renewed", { manager }) : t("servicePage.certificates.renewedBare");
  return manager ? t("servicePage.certificates.notScheduledBy", { manager }) : t("servicePage.certificates.notScheduled");
}

/** The name of the service that presents it: this page's, one of the path, or the end of its id. */
function presenter(certificate: ServiceCertificate): string {
  const { service, reached_by } = props.item;
  const id = certificate.used_by!;
  if (id === service.id) return service.title || service.name;
  const hop = reached_by?.paths?.flatMap((path) => path.hops).find((step) => step.id === id && step.label);
  return hop?.label ?? id.slice(id.lastIndexOf("/") + 1);
}
</script>

<template>
  <PageSection :title="t('servicePage.certificates.title')" data-section="certificates">
    <SectionNote :view="view" :none="t('servicePage.certificates.none')" :now="now" />
    <ul v-if="view.state === 'ok'" class="divide-y divide-border" data-testid="service-certificates">
      <li v-for="{ entry: certificate, key } in keyed(items, (each) => [each.id, each.used_by, each.port])" :key="key" class="space-y-0.5 py-2 first:pt-0 last:pb-0" data-place>
        <p v-if="certificate.names?.length" class="font-mono [overflow-wrap:anywhere]">{{ certificate.names.join(", ") }}</p>
        <p v-else>{{ t("servicePage.certificates.namesUnknown") }}</p>
        <p class="text-muted-foreground">
          <span :class="expiry(certificate).ink">{{ expiry(certificate).text }}</span>{{ t("fleet.services.listJoin") }}<span :class="cn(certificate.renewal?.scheduled === false && 'font-medium text-warning-text')">{{ renewal(certificate) }}</span>
        </p>
        <div class="flex flex-wrap items-center gap-x-2 text-xs leading-5 text-muted-foreground">
          <i18n-t v-if="certificate.used_by" :keypath="certificate.port ? 'servicePage.certificates.presented' : 'servicePage.certificates.presentedBare'" tag="span" scope="global">
            <template #name>
              <RouterLink v-if="certificate.used_by !== item.service.id" :to="words.serviceTarget(certificate.used_by)" :class="TEXT_LINK">{{ presenter(certificate) }}</RouterLink>
              <template v-else>{{ presenter(certificate) }}</template>
            </template>
            <template #port>{{ certificate.port }}</template>
          </i18n-t>
          <SourceLabel :source="{ how: certificate.how, at: certificate.at, within_s: certificate.within_s }" :now="now" />
        </div>
        <p v-if="certificate.current === false" class="text-xs leading-5 text-warning-text">{{ t("servicePage.certificates.earlier") }}</p>
      </li>
    </ul>
  </PageSection>
</template>
