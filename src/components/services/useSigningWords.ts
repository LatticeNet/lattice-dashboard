/**
 * The sentences about signatures (serviceBalanceModel.ts has the facts), for
 * the list, the dialogs and Home, so one thing has one wording everywhere.
 */
import { useI18n } from "vue-i18n";

import { ApiError, type FleetService, type ServiceDeclaration, type ServiceSignResult, type ServiceSnapshot } from "@/lib/api";
import { useAuthStore } from "@/stores/auth";

import { knownRefusal, type ServiceChange } from "./serviceBalanceModel";
import { knownSupervisor, realName, serviceUser, summarizePorts, type PortGroup, type PortReach } from "./serviceRosterModel";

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

  const portGroup = (group: PortGroup): string => t("fleet.services.signing.portAt", { port: group.ports.join(", "), reach: reach(group.reach) });

  /** Ports in one line, at most `limit` of them. */
  function ports(list: readonly string[], limit = 4): string {
    const { shown, more, unread } = summarizePorts(list, limit);
    const names = [...shown.map(portGroup), ...unread].join(t("fleet.services.listJoin"));
    return more > 0 ? t("fleet.services.signing.andMore", { names, n: more }) : names;
  }

  /** The values of a snapshot that tell one version of a service from another, in one line. */
  function values(snapshot: ServiceSnapshot): string {
    const open = snapshot.listen === null ? t("fleet.services.signing.dialog.portsCut") : ports(snapshot.listen) || t("fleet.services.signing.bulk.noPorts");
    return [snapshot.image || snapshot.exe, open].filter(Boolean).join(t("fleet.services.listJoin"));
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

  /** What tells the row from another one in a sentence: its own name, with the user when that is what differs. */
  function serviceName(row: FleetService): string {
    const name = realName(row) ?? (row.title || row.name);
    const uid = serviceUser(row);
    if (uid === undefined) return name;
    return t("fleet.services.nameWithUser", { name, user: uid === "0" ? "root" : t("fleet.services.user", { uid }) });
  }

  return { change, day, field, isMe, ports, portGroup, reason, refusal, serviceName, signature, value, values };
}

export type SigningWords = ReturnType<typeof useSigningWords>;
