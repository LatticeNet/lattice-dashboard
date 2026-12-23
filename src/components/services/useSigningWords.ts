/**
 * The sentences about signatures (serviceBalanceModel.ts has the facts), for
 * the list, the dialogs and Home, so one thing has one wording everywhere.
 */
import { useI18n } from "vue-i18n";

import { ApiError, type FleetService, type ServiceDeclaration, type ServiceDifference, type ServiceSignResult, type ServiceSnapshot } from "@/lib/api";
import { formatCount } from "@/lib/format";
import { useAuthStore } from "@/stores/auth";

import { VALUE_FIELDS, changesOf, firstListeners, knownRefusal, portsMinus, serviceIdentity, type ListenLine, type ServiceChange } from "./serviceBalanceModel";
import { knownSupervisor, type PortReach } from "./serviceRosterModel";

/** Who signs what the server took over from the old workload records. */
const TAKEN_OVER = "migration";

export function useSigningWords() {
  const { t, te, locale } = useI18n();
  const auth = useAuthStore();

  const reach = (value: PortReach): string => t(`fleet.services.ports.reach.${value}`);
  const orNone = (value: string): string => value || t("fleet.services.signing.none");

  /** "23 Dec", with the year when it is not this one. */
  function day(at: string | undefined): string {
    const date = new Date(at ?? "");
    if (Number.isNaN(date.getTime())) return "";
    const year = date.getFullYear() === new Date().getFullYear() ? undefined : ("numeric" as const);
    return date.toLocaleDateString(locale.value, { month: "short", day: "numeric", year });
  }

  function field(key: string): string {
    const known = `fleet.services.signing.field.${key}`;
    return te(known) ? t(known) : key;
  }

  /** One value of a compared field, in the words the list uses for it. */
  function value(key: string, raw: string): string {
    if (key === "supervisor") {
      const known = knownSupervisor(raw);
      if (known) return t(`fleet.services.supervisor.${known}`);
    }
    const origin = `fleet.services.signing.origin.${raw}`;
    return key === "origin" && raw && te(origin) ? t(origin) : orNone(raw);
  }

  function change(item: ServiceChange): string {
    switch (item.kind) {
      case "value":
        return t("fleet.services.signing.change.value", { field: field(item.field), from: value(item.field, item.from), to: value(item.field, item.to) });
      case "portsUnknown":
        return t("fleet.services.signing.change.portsUnknown");
      case "portMoved":
        return t("fleet.services.signing.change.portMoved", { port: item.port, from: reach(item.from), to: reach(item.to) });
      case "portAlso":
      case "portLeft":
        return t(`fleet.services.signing.change.${item.kind}`, { port: item.port, reach: reach(item.reach) });
      default:
        return t(`fleet.services.signing.change.${item.kind}`, { port: item.port });
    }
  }

  /** One address with its ports, exactly as the machine reported the address: "tcp/10.0.0.4:22 (private network)". */
  function listener(line: ListenLine): string {
    if (!line.reach) return line.address;
    const at = line.ports.length === 1 ? `${line.address}:${line.ports[0]}` : `${line.address}: ${line.ports.join(", ")}`;
    return t("fleet.services.signing.portAt", { port: at, reach: reach(line.reach) });
  }

  /** Differences in one line for a signing dialog: `change` folds addresses of one kind, and here each is named. */
  function differences(list: readonly ServiceDifference[], limit = 4): string {
    const parts = list.flatMap((difference): string[] => {
      const { declared, observed } = difference;
      if (difference.field !== "listen" || !Array.isArray(declared) || !Array.isArray(observed)) return changesOf([difference]).map(change);
      const side = (key: "opened" | "closed", ports: string[]): string[] => {
        const { lines, more } = firstListeners(ports, limit);
        if (!lines.length) return [];
        const at = lines.map(listener).join(t("fleet.services.listJoin"));
        return [t(`fleet.services.signing.change.${key}`, { at: more > 0 ? t("fleet.services.signing.values.morePorts", { text: at, n: formatCount(more) }, more) : at })];
      };
      return [...side("opened", portsMinus(observed, declared)), ...side("closed", portsMinus(declared, observed))];
    });
    return parts.join(t("fleet.services.listJoin"));
  }

  /** Every value of a snapshot in one line. Only ports can be left out, and then the line says how many. */
  function values(snapshot: ServiceSnapshot, limit = 4): string {
    const fields = VALUE_FIELDS.filter((key) => snapshot[key]).map((key) => (key === "enabled" ? t("fleet.services.signing.change.is", { field: field(key), value: snapshot.enabled! }) : value(key, snapshot[key]!)));
    if (snapshot.listen === null) return [...fields, t("fleet.services.signing.values.portsCut")].join(t("fleet.services.listJoin"));
    const { lines, more } = firstListeners(snapshot.listen, limit);
    const open = lines.length ? lines.map(listener) : [t("fleet.services.signing.bulk.noPorts")];
    const text = [...fields, ...open].join(t("fleet.services.listJoin"));
    return more > 0 ? t("fleet.services.signing.values.morePorts", { text, n: formatCount(more) }, more) : text;
  }

  /** Who signed or retired it, and when. */
  function signature(declaration: ServiceDeclaration): string {
    const { state, signed_by: who } = declaration;
    const date = day(declaration.signed_at);
    if (state !== "retired" && who === TAKEN_OVER) return t("fleet.services.signing.by.signedRecord", { date });
    const verb = state === "retired" ? "retired" : "signed";
    return isMe(who) ? t(`fleet.services.signing.by.${verb}You`, { date }) : t(`fleet.services.signing.by.${verb}`, { who, date });
  }

  const isMe = (who: string | undefined): boolean => !!who && who === auth.principal?.actor_id;

  function refusal(result: ServiceSignResult): string {
    const known = knownRefusal(result.error);
    return known ? t(`fleet.services.signing.refused.${known}`) : result.error || t("fleet.services.signing.refused.unanswered");
  }

  /** What went wrong, in the console's words when the server gave a code it knows. */
  function reason(error: unknown): string {
    const known = error instanceof ApiError ? (error.isForbidden ? "forbidden" : knownRefusal(error.code)) : undefined;
    if (known) return t(`fleet.services.signing.refused.${known}`);
    return error instanceof Error ? error.message : String(error);
  }

  /** What tells the row from every other one on its machine, with the user in words. */
  function serviceName(row: FleetService): string {
    const { name, uid } = serviceIdentity(row);
    if (uid === undefined) return name;
    return t("fleet.services.nameWithUser", { name, user: uid === "0" ? "root" : t("fleet.services.user", { uid }) });
  }

  /** The same with the machine, for a control in a list of several machines. */
  const nameOnMachine = (row: FleetService): string => t("fleet.services.nameWithUser", { name: serviceName(row), user: row.node_name || row.node_id });

  return { change, day, differences, field, isMe, listener, nameOnMachine, reason, refusal, serviceName, signature, value, values };
}

export type SigningWords = ReturnType<typeof useSigningWords>;
