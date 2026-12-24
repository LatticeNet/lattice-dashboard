<script setup lang="ts">
/**
 * What Cloudflare Access does with a name, in words. That no application
 * covers it is a fact and no verdict, so nothing here has a colour. `brief` is
 * for a cell of a list: one sentence, and that some paths are apart from it. The
 * whole note adds what the policies decide and which paths those are. The names, hosts and
 * decisions are Cloudflare's text and stand as text.
 */
import { computed, toRef } from "vue";
import { useI18n } from "vue-i18n";

import type { NameAccess } from "@/lib/api";
import { formatCount } from "@/lib/format";

import { gapAfter } from "@/lib/textGap";

import { ACCESS_STATES, isKnown } from "../servicePageModel";
import ServerCode from "./ServerCode.vue";
import { useServicePageWords } from "./useServicePageWords";

const props = defineProps<{ access: NameAccess; /** The name it is about: the host of the application is said when it is another. */ name?: string; brief?: boolean; now: number }>();

const { t } = useI18n();
const words = useServicePageWords(toRef(props, "now"));

const PATHS_LISTED = 6;
const state = computed(() => (isKnown(ACCESS_STATES, props.access.state) ? props.access.state : undefined));
const reason = computed(() => (state.value === "not_known" ? words.reason(props.access.reason) : undefined));
const sentence = computed(() => {
  if (!state.value) return "";
  if (reason.value) return t("servicePage.access.notKnownReason", { reason: reason.value });
  const { app } = props.access;
  if (app && state.value === "app") return t("servicePage.access.appNamed", { app });
  if (app && state.value === "bypass") return t("servicePage.access.bypassNamed", { app });
  return t(`servicePage.access.${state.value}`);
});
/** An application that covers the name says nothing of the paths that have their own rule. */
const pathsApart = computed(() => props.brief && (state.value === "app" || state.value === "bypass") && !!props.access.paths?.length);
const details = computed(() => {
  if (props.brief || !state.value) return [];
  const { host, decisions = [], paths = [] } = props.access;
  const more = paths.length - PATHS_LISTED;
  const listed = paths.slice(0, PATHS_LISTED).join(", ");
  return [
    ...(host && host !== props.name ? [{ key: "host", label: t("servicePage.access.host"), text: host, more: "" }] : []),
    ...(decisions.length ? [{ key: "decisions", label: t("servicePage.access.decisions"), text: decisions.join(", "), more: "" }] : []),
    ...(paths.length ? [{ key: "paths", label: t(state.value === "paths" ? "servicePage.access.onlyPaths" : "servicePage.access.ownPaths"), text: listed, more: more > 0 ? t("servicePage.access.morePaths", { n: formatCount(more) }) : "" }] : []),
  ];
});
</script>

<template>
  <div class="[overflow-wrap:anywhere]" :data-access="access.state" data-testid="name-access">
    <p v-if="state">
      {{ sentence }}<template v-if="access.reason && !reason">{{ t("servicePage.stop") }}{{ gapAfter(t("servicePage.stop")) }}<ServerCode kind="reason" :code="access.reason" /></template>
    </p>
    <p v-else><ServerCode kind="access" :code="access.state" /></p>
    <p v-if="pathsApart">{{ t("servicePage.access.pathsApart") }}</p>
    <p v-for="detail in details" :key="detail.key">{{ detail.label }}{{ gapAfter(detail.label) }}<span class="font-mono text-foreground">{{ detail.text }}</span><template v-if="detail.more">{{ " " }}{{ detail.more }}</template></p>
  </div>
</template>
