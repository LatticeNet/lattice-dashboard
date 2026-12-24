/**
 * What the service list prints for a row, in words: its state, what differs
 * from its signature, and what is not known. Worked out once per read and row,
 * and printed in two places, because a phone has no room for a state column.
 */
import { computed, type Ref } from "vue";
import { useI18n } from "vue-i18n";

import type { FleetService, ServiceHealth } from "@/lib/api";
import { formatAge, formatCount } from "@/lib/format";
import type { ServiceMark } from "@/views/fleet/attentionModel";

import { changesOf, unexpectedPorts } from "./serviceBalanceModel";
import { formatServiceUsage } from "./servicePageModel";
import {
  hasPortDetail,
  healthOf,
  isGone,
  isUnmanaged,
  knownSupervisor,
  offBalance,
  realName,
  serviceState,
  serviceUser,
  summarizePorts,
  type PortSummary,
  type ServiceState,
} from "./serviceRosterModel";
import { useSigningWords } from "./useSigningWords";

const TONE_INK: Record<ServiceState["tone"], string> = {
  destructive: "font-medium text-destructive",
  warning: "font-medium text-warning-text",
  muted: "text-muted-foreground",
  success: "text-foreground",
};

export interface StateLines {
  primary: string;
  secondary: string;
  ink: string;
  /** It answers, with a replica down. */
  short: boolean;
}

/** What differs from the signature, in one line that opens the decision. Undefined for a row that asks for none. */
export interface SigningLine {
  text: string;
  /** How many more differences the dialog has. */
  more: number;
  /** Under the line, in place of the state of a service that has none. */
  detail?: string;
  /** For the tooltip and a screen reader: every difference. */
  whole: string;
}

/** What a row's cells print, worked out when the row is first drawn and kept until the next read, so typing costs only the rows on the page. */
export interface RowView {
  health: ServiceHealth;
  name: string;
  realName?: string;
  runs: string;
  runsDetail: string;
  usageLine?: string;
  ports: PortSummary;
  portDetail: boolean;
  state: StateLines;
  /** Failed or restarting, which is said before anything about a signature. */
  broken: boolean;
  signing?: SigningLine;
  /** The machine says that it does not report its services: no state, and no fault. */
  withheld: boolean;
  /** Why nobody can say whether it still runs as signed. */
  notKnown?: string;
}

export function useServiceRowView(options: {
  now: Readonly<Ref<number>>;
  marks: Readonly<Ref<ReadonlyMap<string, ServiceMark[]>>>;
  /** The ports nobody signed that an open incident names on the row. */
  unexpectedOn: (row: FleetService) => string | undefined;
}) {
  const { now, marks, unexpectedOn } = options;
  const { t, locale } = useI18n();
  const words = useSigningWords();

  function age(at: string | undefined): string {
    return at ? formatAge(now.value - Date.parse(at), locale.value) : "";
  }

  function supervisorLabel(row: FleetService): string {
    const known = knownSupervisor(row.supervisor);
    return known ? t(`fleet.services.supervisor.${known}`) : row.supervisor;
  }

  /** Whose it is, for a user unit or a loose process: two users can run the same name on one machine. */
  function userLabel(row: FleetService): string {
    const uid = serviceUser(row);
    if (uid === undefined) return "";
    return uid === "0" ? "root" : t("fleet.services.user", { uid });
  }

  /** The line under "how it runs": the image of a container, the user of a user unit, or the user and process count of a loose process. */
  function runsDetail(row: FleetService): string {
    if (row.supervisor === "compose" || row.supervisor === "container") return row.image ?? "";
    const processes = isUnmanaged(row) && (row.count ?? 0) > 1 ? t("fleet.services.processes", { n: formatCount(row.count!) }) : "";
    return [userLabel(row), processes].filter(Boolean).join(t("fleet.services.listJoin"));
  }

  function failureWords(state: ServiceState): string {
    const reason = state.reason;
    if (!reason) return "";
    if (reason.kind === "exitCode") return t("fleet.services.state.exitCode", { code: reason.code });
    return reason.kind === "result" ? t(`fleet.services.state.result.${reason.result}`) : reason.text;
  }

  /** The state in words: what an operator would say, with the number that matters. */
  function stateLines(row: FleetService): StateLines {
    if (row.balance_reason === "withheld") return { primary: t("orders.withheld.word"), secondary: "", ink: TONE_INK.muted, short: false };
    if (row.balance_reason === "not_listed_now" || row.balance_reason === "session_ended") return { primary: t("fleet.services.signing.line.idle"), secondary: "", ink: TONE_INK.muted, short: false };
    const state = serviceState(row);
    const replicas = state.replicas ? t("fleet.services.state.replicas", { running: state.replicas.running, total: state.replicas.total }) : "";
    const why = failureWords(state);
    let primary = "";
    let secondary = "";
    switch (state.health) {
      case "failed":
        primary = why ? t("fleet.services.state.failedWith", { reason: why }) : t("fleet.services.state.failed");
        secondary = replicas;
        break;
      case "flapping":
        primary = state.restarts ? t("fleet.services.state.flappingCount", { n: formatCount(state.restarts) }) : t("fleet.services.state.flapping");
        secondary = why;
        break;
      case "unknown":
        primary = t("fleet.services.state.unknown");
        secondary = state.lastSeen ? t("fleet.services.state.lastSeen", { age: age(state.lastSeen) }) : "";
        break;
      case "stopped":
        primary = t("fleet.services.state.stopped");
        secondary = replicas;
        break;
      default:
        primary = replicas || (state.since ? t("fleet.services.state.runningFor", { age: age(state.since) }) : t("fleet.services.state.running"));
        secondary = replicas && state.since ? t("fleet.services.state.since", { age: age(state.since) }) : "";
    }
    // `short`: it answers, with a replica down. The mark beside the name turns amber with the sentence.
    return { primary, secondary, ink: TONE_INK[state.tone], short: state.health === "running" && state.tone === "warning" };
  }

  function signingLine(row: FleetService): SigningLine | undefined {
    const line = (text: string, over: Partial<SigningLine> = {}): SigningLine => ({ text, more: 0, whole: text, ...over });
    const off = offBalance(row);
    const date = words.day(row.declaration?.signed_at);
    if (off === "gone") {
      const checked = age(row.observed_at);
      return line(t("fleet.services.signing.balance.gone"), {
        detail: checked ? t("fleet.services.signing.line.goneChecked", { date, age: checked }) : t("fleet.services.signing.line.goneSigned", { date }),
      });
    }
    if (off === "returned") return line(t("fleet.services.signing.balance.returned"), { detail: t("fleet.services.signing.line.returned", { date }) });
    if (off === "drifted") {
      const changes = changesOf(row.drift ?? []).map(words.change);
      if (!changes.length) return line(t("fleet.services.signing.balance.drifted"));
      return line(t("fleet.services.signing.line.drifted", { change: changes[0]! }), {
        more: changes.length - 1,
        whole: t("fleet.services.signing.line.drifted", { change: changes.join(t("fleet.services.listJoin")) }),
      });
    }
    const unexpected = unexpectedOn(row);
    if (unexpected === undefined) return undefined;
    const { ports, more } = unexpectedPorts(unexpected);
    const names = ports.map(({ port, reach }) => t("fleet.services.signing.portAt", { port, reach: t(`fleet.services.ports.reach.${reach}`) }));
    if (!names.length) return line(t("fleet.services.signing.home.unexpected"));
    return line(t("fleet.services.signing.line.unexpected", { port: names[0]! }), {
      more: names.length - 1 + more,
      whole: t("fleet.services.signing.line.unexpected", { port: names.join(t("fleet.services.listJoin")) }),
    });
  }

  function usageLine(row: FleetService): string | undefined {
    const formatted = formatServiceUsage(row.usage);
    if (!formatted) return undefined;
    const parts = [formatted.memText, t("fleet.services.state.usageCpu", { cpu: formatted.cpuPercentText })];
    if (formatted.ioRateText) parts.push(formatted.ioRateText);
    return parts.join(" · ");
  }

  function viewOf(row: FleetService): RowView {
    const ports = summarizePorts(row.ports);
    return {
      health: healthOf(row.health),
      name: row.title || row.name,
      realName: realName(row),
      runs: supervisorLabel(row),
      runsDetail: runsDetail(row),
      usageLine: usageLine(row),
      ports,
      portDetail: hasPortDetail(row, ports),
      state: stateLines(row),
      broken: !isGone(row) && ["failed", "flapping"].includes(healthOf(row.health)),
      signing: signingLine(row),
      withheld: row.balance_reason === "withheld",
      notKnown: words.notKnown(row),
    };
  }
  /** Empty again after each read (new rows, a new "now") and in another language. */
  const views = computed(() => {
    void [now.value, locale.value, marks.value];
    return new WeakMap<FleetService, RowView>();
  });
  function view(row: FleetService): RowView {
    const cache = views.value;
    let known = cache.get(row);
    if (!known) cache.set(row, (known = viewOf(row)));
    return known;
  }

  return { view, supervisorLabel };
}
