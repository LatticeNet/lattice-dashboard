/**
 * GET /api/names (design 35 S4, section 11): every A, AAAA and CNAME name of
 * the zones a Cloudflare token can read, the way each record leads, and how
 * whole that knowledge is. For `inventory:read` on every machine; a server from
 * before it answers 404.
 *
 * Codes are open strings, as in servicePageTypes.
 */
import type { NameAccess, ServiceHop, ServicePath } from "./servicePageTypes";

type Code<T extends string> = T | (string & {});

/** One part of the import. Its `status` is about the last attempt, and `read_at` about what is held. */
export interface NamesImportPart {
  part: Code<"zones" | "records" | "tunnels" | "tunnel_rules" | "tunnel_connectors" | "access">;
  /** The zones the part speaks for. */
  zones?: string[];
  /** Left out for an account that may not read the machines. */
  tunnel?: { id: string; label: string };
  status: Code<"ok" | "denied" | "failed" | "cut" | "never">;
  read_at?: string;
  /** When the last attempt did not replace the content. */
  tried_at?: string;
  /** Too old to prove that something is not there. */
  old?: boolean;
  count?: number;
  /** Cloudflare's error number, or the HTTP status when it gave none. */
  code?: number;
  message?: string;
}

export interface NamesImport {
  status: Code<"off" | "refused" | "never" | "ok" | "partial" | "failed">;
  /** Why it is off or the token file is refused. */
  code?: string;
  running: boolean;
  read_at?: string;
  /** Left out while a read is due at once. */
  next_at?: string;
  /** Cloudflare asked to wait until then. */
  wait_until?: string;
  parts?: NamesImportPart[];
}

/** One way of a name from one of its records to where it ends. A name has a row for each record, for each rule of its tunnel by path, and for each target of its front. */
export interface NameRow {
  /** Can begin with "*.". */
  name: string;
  type: Code<"A" | "AAAA" | "CNAME">;
  zone: string;
  /** Empty where it names a tunnel that this account may not see. */
  content: string;
  proxied: boolean;
  /** The rule of the tunnel is for requests whose path matches this regular expression. */
  url_path?: string;
  end: ServicePath["end"];
  /** There whenever `end` is not "service". */
  reason?: string;
  service_id?: string;
  /** The machine it ends on, when one is known. */
  node_id?: string;
  /** Where Lattice last saw the address, and until when. With `address_released` the machine has another one now; with `address_unknown` it was removed from Lattice and may still run. */
  was?: { node_id: string; label: string; until: string };
  doubt?: ServicePath["doubt"];
  access: NameAccess;
  path: ServiceHop[];
}

export interface NamesReport {
  as_of: string;
  import: NamesImport;
  names: NameRow[];
  /** There are more rows than one answer holds, so names are missing. */
  cut?: boolean;
}
