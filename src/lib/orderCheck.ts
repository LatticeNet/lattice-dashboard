/**
 * What the shared second factor dialog says, and whether there is a point in
 * opening it. A server that asks before orders knows which accounts have a
 * second factor and does not ask the others. One from before it asks for a
 * token that may reveal secrets whether the account has one or not.
 */
import { serverBoundsOrders, type Principal } from "@/lib/api";

/** Only a server that remembers the check for later orders may have them promised. */
export function orderCheckDescription(boundsOrders: boolean): "orders.check.description" | "orders.check.descriptionOnce" {
  return boundsOrders ? "orders.check.description" : "orders.check.descriptionOnce";
}

export interface SecondFactorReads {
  principal: () => Principal | undefined;
  /** The page may have read it before an authenticator was set up. */
  reread: () => Promise<void>;
  passkeys: () => Promise<readonly unknown[]>;
}

/** Whether the account is known to have nothing to confirm with. Whatever cannot be read counts as having something: the dialog then opens as ever. */
export async function lacksSecondFactor(reads: SecondFactorReads): Promise<boolean> {
  const maybe = () => reads.principal()?.totp_enabled === false && !serverBoundsOrders(reads.principal());
  if (!maybe()) return false;
  await reads.reread();
  if (!maybe()) return false;
  try {
    return (await reads.passkeys()).length === 0;
  } catch {
    return false;
  }
}
