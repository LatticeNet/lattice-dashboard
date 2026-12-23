import assert from "node:assert/strict";
import test from "node:test";

// The keepalive surfaces build many keys from a value (`fleet.keepalive.kind.${kind}`),
// which the literal-key coverage in i18n/__tests__ cannot see. Each list
// below is the set of values the code can produce, so a new kind, filter,
// step or error without copy fails here instead of rendering a dotted path.
import enFleet from "../../../i18n/locales/en/fleet.ts";
import enPlatform from "../../../i18n/locales/en/platform.ts";
import zhFleet from "../../../i18n/locales/zh-CN/fleet.ts";
import zhPlatform from "../../../i18n/locales/zh-CN/platform.ts";
import { INCIDENT_FILTERS, INCIDENT_KINDS, SNOOZE_MINUTES, type WindowDraftError, type WindowPhase } from "../incidentsModel.ts";
import { ADVICE_CODES, ATTENTION_CLAIMS, CAPABILITIES } from "../attentionModel.ts";
import { CLEANUP_KINDS } from "../../../components/services/serviceCleanupModel.ts";
import { LOOP_STEP_ORDER } from "../loopHealthModel.ts";
import { BARK_LEVELS, type RuleIncidentError } from "../../platform/notificationsModel.ts";
import { SENT_OUTCOMES, type SentNoteKey, type SentState } from "../../platform/notifySentModel.ts";
import { CRITICAL_ALERT_EVENTS, eventKey } from "../../../lib/incidentSeverity.ts";

const en = { ...enFleet, ...enPlatform } as Record<string, unknown>;
const zh = { ...zhFleet, ...zhPlatform } as Record<string, unknown>;

function lookup(messages: Record<string, unknown>, key: string): unknown {
  return key.split(".").reduce<unknown>((node, seg) => (node && typeof node === "object" ? (node as Record<string, unknown>)[seg] : undefined), messages);
}

const WINDOW_ERRORS: WindowDraftError[] = ["name", "nameLong", "reasonLong", "target", "start", "end", "endBeforeStart", "endPast", "tooLong"];
const WINDOW_PHASES: WindowPhase[] = ["upcoming", "active", "ended"];
const RULE_ERRORS: RuleIncidentError[] = ["after", "barkLevel", "quietTimes", "quietSame", "quietZone"];
const SENT_STATES: SentState[] = ["sent", "failed", "retrying", "queued", "not_routed", "held"];
const SENT_NOTES: SentNoteKey[] = ["heldMaintenance", "heldSnoozed", "heldFlapping", "quietHours", "withdrawnOpen", "withdrawnRecovery", "escalation", "noRule", "noChannel", "noOtherChannel", "redriven", "interrupted", "channelDeleted", "channelDisabled"];

const keys = [
  ...INCIDENT_KINDS.map((kind) => `fleet.keepalive.kind.${kind.replace(".", "_")}`),
  ...INCIDENT_KINDS.filter((kind) => kind !== "monitor.down").map((kind) => `fleet.keepalive.claim.${kind.replace(".", "_")}`),
  ...ATTENTION_CLAIMS.map((claim) => `fleet.keepalive.claim.${claim}`),
  ...[...ADVICE_CODES, "unit_failedWith", "crash_loopCount", "driftedIn", "port_unexpectedOn"].map((advice) => `fleet.keepalive.advice.${advice}`),
  ...["join", "named", "more", "none", "unknown"].map((part) => `fleet.keepalive.affects.${part}`),
  ...[...CAPABILITIES.values()].map((capability) => `fleet.keepalive.capability.${capability}`),
  ...CLEANUP_KINDS.map((kind) => `fleet.services.cleanup.kind.${kind}`),
  ...["certificate", "container", "other"].map((kind) => `fleet.services.cleanup.since.${kind}`),
  ...["certificate", "container", "containerBare", "process", "processMore"].map((detail) => `fleet.services.cleanup.detail.${detail}`),
  ...["missing", "certificate"].map((note) => `fleet.services.linked.${note}`),
  ...INCIDENT_FILTERS.map((filter) => `fleet.keepalive.filter.${filter}`),
  ...SNOOZE_MINUTES.map((minutes) => `fleet.keepalive.snooze.m${minutes}`),
  ...WINDOW_PHASES.map((phase) => `fleet.keepalive.maintenance.phase.${phase}`),
  ...WINDOW_ERRORS.map((error) => `fleet.keepalive.maintenance.error.${error}`),
  ...LOOP_STEP_ORDER.map((step) => `fleet.loop.step.${step}`),
  ...BARK_LEVELS.map((level) => `platform.notifications.incidents.levels.${level}`),
  ...BARK_LEVELS.map((level) => `platform.notifications.incidents.levelNames.${level}`),
  ...[...INCIDENT_KINDS, ...CRITICAL_ALERT_EVENTS].map((event) => `platform.notifications.incidents.kinds.${eventKey(event)}`),
  ...["critical", "warning"].map((severity) => `fleet.keepalive.severity.${severity}`),
  ...RULE_ERRORS.map((error) => `platform.notifications.incidents.errors.${error}`),
  ...SENT_STATES.map((state) => `platform.notifications.sent.state.${state}`),
  ...SENT_OUTCOMES.map((outcome) => `platform.notifications.sent.outcomeFilter.${outcome}`),
  ...SENT_NOTES.map((note) => `platform.notifications.sent.note.${note}`),
];

test("every key the keepalive surfaces build from a value has copy in both locales", () => {
  const missing = keys.flatMap((key) => [
    ...(typeof lookup(en, key) === "string" ? [] : [`${key} (en)`]),
    ...(typeof lookup(zh, key) === "string" ? [] : [`${key} (zh-CN)`]),
  ]);
  assert.deepEqual(missing, []);
});

test("no copy about certificates, leftovers or affects claims that something is unused or safe to delete", () => {
  const strings: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === "string") strings.push(node);
    else if (node && typeof node === "object") Object.values(node).forEach(walk);
  };
  for (const messages of [en, zh]) {
    for (const key of ["fleet.services.cleanup", "fleet.services.linked", "fleet.keepalive.affects", "fleet.keepalive.advice", "fleet.keepalive.claim"]) walk(lookup(messages, key));
  }
  assert.ok(strings.length > 80, "the walk found the copy");
  assert.deepEqual(strings.filter((text) => /unused|not used|safe to|delete|remove|clean up|未使用|没有使用|没用|无用|可以删|删除|清理/i.test(text)), []);
});

test("a certificate without a row is not said to be without a use", () => {
  for (const messages of [en, zh]) assert.doesNotMatch(String(lookup(messages, "fleet.services.linked.certificate")), /seen|see every|没有看到|未见|看不到/);
});
