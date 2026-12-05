<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Network, Plus, Trash2 } from "lucide-vue-next";

import { api, type Node, type NodeReachabilitySpec, type PortForwardingRule } from "@/lib/api";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const props = defineProps<{
  node: Node;
  canAdmin: boolean;
}>();

const emit = defineEmits<{
  (e: "updated"): void;
}>();

const { t } = useI18n();

const mode = ref<string>(props.node.reachability_spec?.mode || "direct");
const ingressHost = ref<string>(props.node.reachability_spec?.ingress_host || props.node.public_ip || "");
const rules = ref<PortForwardingRule[]>((props.node.reachability_spec?.port_forwardings ?? []).map((r) => ({ ...r })));
const dirty = ref(false);
const saving = ref(false);

const draftRule = reactive({
  protocol: "tcp",
  external_port: 40000,
  internal_port: 22,
  purpose: "ssh",
  comment: "",
});

watch(
  () => [props.node.id, props.node.reachability_spec?.updated_at] as const,
  ([id], oldVal) => {
    const prevId = oldVal?.[0];
    if (id !== prevId || !dirty.value) {
      mode.value = props.node.reachability_spec?.mode || "direct";
      ingressHost.value = props.node.reachability_spec?.ingress_host || props.node.public_ip || "";
      rules.value = (props.node.reachability_spec?.port_forwardings ?? []).map((r) => ({ ...r }));
      dirty.value = false;
    }
  },
);

const isNatMode = computed(() => mode.value === "nat_port_mapped");

function addRule() {
  const ext = Number(draftRule.external_port);
  const internal = Number(draftRule.internal_port);
  if (
    !Number.isInteger(ext) ||
    !Number.isInteger(internal) ||
    ext <= 0 ||
    ext > 65535 ||
    internal <= 0 ||
    internal > 65535
  ) {
    toast.error(t("fleet.nodes.nat.invalidPort"));
    return;
  }
  rules.value.push({
    id: `pf_local_${Date.now()}`,
    protocol: draftRule.protocol,
    external_port: ext,
    internal_port: internal,
    purpose: draftRule.purpose,
    comment: draftRule.comment.trim() || undefined,
    source: "manual",
  });
  draftRule.comment = "";
  dirty.value = true;
}

function removeRule(idx: number) {
  rules.value.splice(idx, 1);
  dirty.value = true;
}

async function saveReachability() {
  if (!props.canAdmin) return;
  saving.value = true;
  try {
    const spec: NodeReachabilitySpec = {
      ...props.node.reachability_spec,
      mode: mode.value,
      ingress_host: ingressHost.value.trim() || undefined,
      port_forwardings: rules.value.map((r) => ({
        ...r,
        id: r.id.startsWith("pf_local_") ? "" : r.id,
      })),
    };
    const res = await api.sovereign.nodeReachability.update(props.node.id, spec);
    rules.value = (res.reachability?.port_forwardings ?? []).map((r) => ({ ...r }));
    dirty.value = false;
    toast.success(t("fleet.nodes.nat.saved"));
    emit("updated");
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section id="node-nat-reachability" class="space-y-4 rounded-lg border border-border bg-card p-4">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0 flex-1">
        <h3 class="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Network class="size-4 text-primary" aria-hidden="true" />
          {{ $t("fleet.nodes.nat.title") }}
        </h3>
        <p class="mt-0.5 text-xs text-muted-foreground">{{ $t("fleet.nodes.nat.description") }}</p>
      </div>
      <Button v-if="canAdmin" size="sm" :disabled="saving || !dirty" class="shrink-0" @click="saveReachability">
        {{ $t("common.actions.save") }}
      </Button>
    </div>

    <div class="grid gap-3 sm:grid-cols-2">
      <div class="space-y-1">
        <label for="nat-mode-select" class="text-xs font-medium text-muted-foreground">
          {{ $t("fleet.nodes.nat.modeLabel") }}
        </label>
        <select
          id="nat-mode-select"
          v-model="mode"
          :disabled="!canAdmin"
          class="h-9 w-full rounded border border-input bg-background px-2.5 text-xs text-foreground"
          @change="dirty = true"
        >
          <option value="direct">{{ $t("fleet.nodes.nat.modes.direct") }}</option>
          <option value="nat_port_mapped">{{ $t("fleet.nodes.nat.modes.natPortMapped") }}</option>
          <option value="nat_outbound_only">{{ $t("fleet.nodes.nat.modes.natOutboundOnly") }}</option>
          <option value="cgnat_cellular">{{ $t("fleet.nodes.nat.modes.cgnatCellular") }}</option>
        </select>
      </div>
      <div class="space-y-1">
        <label for="nat-ingress-host" class="text-xs font-medium text-muted-foreground">
          {{ $t("fleet.nodes.nat.ingressHost") }}
        </label>
        <Input
          id="nat-ingress-host"
          v-model="ingressHost"
          :disabled="!canAdmin"
          placeholder="203.0.113.10"
          class="font-mono text-xs"
          @input="dirty = true"
        />
      </div>
    </div>

    <div v-if="isNatMode || rules.length > 0" class="space-y-3">
      <div class="overflow-x-auto rounded border border-border">
        <table class="w-full text-left text-xs">
          <thead class="border-b border-border bg-muted/40 text-muted-foreground">
            <tr>
              <th class="px-2.5 py-2 font-medium">{{ $t("fleet.nodes.nat.columns.proto") }}</th>
              <th class="px-2.5 py-2 font-medium">{{ $t("fleet.nodes.nat.columns.external") }}</th>
              <th class="px-2.5 py-2 font-medium">{{ $t("fleet.nodes.nat.columns.internal") }}</th>
              <th class="px-2.5 py-2 font-medium">{{ $t("fleet.nodes.nat.columns.purpose") }}</th>
              <th v-if="canAdmin" class="px-2.5 py-2 text-right font-medium">{{ $t("common.actions.remove") }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-border">
            <tr v-if="rules.length === 0">
              <td :colspan="canAdmin ? 5 : 4" class="px-2.5 py-4 text-center text-muted-foreground">
                {{ $t("fleet.nodes.nat.empty") }}
              </td>
            </tr>
            <tr v-for="(rule, idx) in rules" :key="rule.id || idx">
              <td class="px-2.5 py-2 font-mono uppercase">{{ rule.protocol }}</td>
              <td class="px-2.5 py-2 font-mono tabular-nums">
                {{ rule.external_host || ingressHost || "*" }}:{{ rule.external_port }}
              </td>
              <td class="px-2.5 py-2 font-mono tabular-nums">127.0.0.1:{{ rule.internal_port }}</td>
              <td class="px-2.5 py-2 text-muted-foreground">{{ rule.purpose || rule.comment || "-" }}</td>
              <td v-if="canAdmin" class="px-2.5 py-2 text-right">
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-6 text-muted-foreground hover:text-destructive"
                  :aria-label="$t('common.actions.remove')"
                  @click="removeRule(idx)"
                >
                  <Trash2 class="size-3.5" aria-hidden="true" />
                </Button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="canAdmin" class="grid gap-2 sm:grid-cols-5 sm:items-end">
        <div class="space-y-1">
          <label for="nat-draft-proto" class="block text-[11px] font-medium text-muted-foreground sm:sr-only">
            {{ $t("fleet.nodes.nat.columns.proto") }}
          </label>
          <select
            id="nat-draft-proto"
            v-model="draftRule.protocol"
            :aria-label="$t('fleet.nodes.nat.columns.proto')"
            class="h-8 w-full rounded border border-input bg-background px-2 text-xs text-foreground"
          >
            <option value="tcp">TCP</option>
            <option value="udp">UDP</option>
            <option value="both">TCP+UDP</option>
          </select>
        </div>
        <div class="space-y-1">
          <label for="nat-draft-ext" class="block text-[11px] font-medium text-muted-foreground sm:sr-only">
            {{ $t("fleet.nodes.nat.columns.external") }}
          </label>
          <Input
            id="nat-draft-ext"
            v-model.number="draftRule.external_port"
            type="number"
            min="1"
            max="65535"
            step="1"
            class="h-8 font-mono text-xs"
            :aria-label="$t('fleet.nodes.nat.columns.external')"
            :placeholder="$t('fleet.nodes.nat.columns.external')"
          />
        </div>
        <div class="space-y-1">
          <label for="nat-draft-int" class="block text-[11px] font-medium text-muted-foreground sm:sr-only">
            {{ $t("fleet.nodes.nat.columns.internal") }}
          </label>
          <Input
            id="nat-draft-int"
            v-model.number="draftRule.internal_port"
            type="number"
            min="1"
            max="65535"
            step="1"
            class="h-8 font-mono text-xs"
            :aria-label="$t('fleet.nodes.nat.columns.internal')"
            :placeholder="$t('fleet.nodes.nat.columns.internal')"
          />
        </div>
        <div class="space-y-1">
          <label for="nat-draft-purpose" class="block text-[11px] font-medium text-muted-foreground sm:sr-only">
            {{ $t("fleet.nodes.nat.columns.purpose") }}
          </label>
          <select
            id="nat-draft-purpose"
            v-model="draftRule.purpose"
            :aria-label="$t('fleet.nodes.nat.columns.purpose')"
            class="h-8 w-full rounded border border-input bg-background px-2 text-xs text-foreground"
          >
            <option value="ssh">ssh</option>
            <option value="proxy_inbound">proxy_inbound</option>
            <option value="wireguard">wireguard</option>
            <option value="app">app</option>
          </select>
        </div>
        <Button type="button" variant="outline" size="sm" class="h-8 gap-1" @click="addRule">
          <Plus class="size-3.5" aria-hidden="true" />
          {{ $t("common.actions.add") }}
        </Button>
      </div>
    </div>
  </section>
</template>
