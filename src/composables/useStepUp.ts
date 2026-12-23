import { getCurrentScope, nextTick, onScopeDispose, ref } from "vue";
import { useI18n } from "vue-i18n";
import { api } from "@/lib/api";
import { endOrders, onOrdersEnded } from "@/lib/api/orders";
import { formatClock } from "@/lib/format";
import { stepUpRefusalText } from "@/lib/stepUpRefusal";
import {
  isPasskeyCancellation,
  isWebAuthnSupported,
  startAuthentication,
} from "@/lib/webauthn";

export interface StepUpCopy {
  required: string;
  failed: string;
  passkeyFailed: string;
}

/**
 * After a refused code, focus goes back to the form's code field with the
 * code selected, so the next attempt is typed over it. Without this it fell
 * to the page: the submit button is disabled under focus while the check
 * runs. Every step-up form marks its field autocomplete="one-time-code".
 */
async function refocusCode(form: HTMLFormElement | null | undefined): Promise<void> {
  await nextTick();
  const input = form?.isConnected ? form.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]') : null;
  input?.focus();
  input?.select();
}

export interface StepUpOptions {
  /** The shared dialog: it stays when a page is left, while an order of the session waits for it. */
  ofSession?: boolean;
}

export function useStepUp(copy: StepUpCopy, options: StepUpOptions = {}) {
  const { t } = useI18n();
  const open = ref(false);
  const code = ref("");
  const error = ref("");
  const pending = ref<"" | "totp" | "passkey">("");
  const grant = ref("");
  const grantExpiresAt = ref(0);
  const supportsPasskey = isWebAuthnSupported();

  let resolveGrant: ((grant: string) => void) | undefined;
  let rejectGrant: ((error: Error) => void) | undefined;

  // Cancel, a left page and an ended session all end what waits here, whoever
  // ended it: the dialog closes, and an answer still on its way is nobody's.
  let attempt = 0;
  function close() {
    attempt += 1;
    pending.value = "";
    open.value = false;
    rejectGrant?.(new Error(copy.required));
    resolveGrant = undefined;
    rejectGrant = undefined;
  }
  /** One submitted code or passkey: over when the dialog was closed since, by whatever ended the orders too. */
  function beginAttempt() {
    const mine = attempt;
    return { over: () => mine !== attempt };
  }
  const stopListening = onOrdersEnded((sessionWaits) => {
    if (!(options.ofSession && sessionWaits)) close();
  });
  if (getCurrentScope()) {
    onScopeDispose(() => {
      if (open.value) endOrders();
      stopListening();
    });
  }

  function cachedGrant(): string {
    if (grant.value && Date.now() < grantExpiresAt.value - 1000) return grant.value;
    return "";
  }

  function accept(nextGrant: string, expiresAt: string) {
    grant.value = nextGrant;
    grantExpiresAt.value = Date.parse(expiresAt);
    open.value = false;
    resolveGrant?.(nextGrant);
    resolveGrant = undefined;
    rejectGrant = undefined;
  }

  function request(): Promise<string> {
    const cached = cachedGrant();
    if (cached) return Promise.resolve(cached);
    code.value = "";
    error.value = "";
    open.value = true;
    return new Promise((resolve, reject) => {
      resolveGrant = resolve;
      rejectGrant = reject;
    });
  }

  async function submitTotp() {
    const trimmed = code.value.trim();
    if (!trimmed || pending.value) return;
    // The form being submitted: the focused field or button sits inside it.
    const form = typeof document === "undefined" ? null : document.activeElement?.closest("form");
    const check = beginAttempt();
    pending.value = "totp";
    error.value = "";
    try {
      const result = await api.security.stepUp(trimmed);
      if (check.over()) return;
      accept(result.grant, result.expires_at);
    } catch (err) {
      if (check.over()) return;
      error.value = stepUpRefusalText(err, t, formatClock) ?? (err instanceof Error ? err.message : copy.failed);
      pending.value = "";
      await refocusCode(form);
    } finally {
      if (!check.over()) pending.value = "";
    }
  }

  async function submitPasskey() {
    if (!supportsPasskey || pending.value) return;
    const check = beginAttempt();
    pending.value = "passkey";
    error.value = "";
    try {
      const begin = await api.security.stepUpWebAuthnBegin();
      if (check.over()) return;
      const credential = await startAuthentication(begin.publicKey);
      if (check.over()) return;
      const result = await api.security.stepUpWebAuthnFinish(begin.challenge_id, credential);
      if (check.over()) return;
      accept(result.grant, result.expires_at);
    } catch (err) {
      if (!check.over() && !isPasskeyCancellation(err)) {
        error.value = err instanceof Error ? err.message : copy.passkeyFailed;
      }
    } finally {
      if (!check.over()) pending.value = "";
    }
  }

  /** Forget the cached grant, so the next request() prompts: the server refused it. */
  function invalidate() {
    grant.value = "";
    grantExpiresAt.value = 0;
  }

  /** The operator pressed cancel: that ends this check and every order that waits, in one step. */
  function cancel() {
    endOrders();
  }

  return {
    open,
    code,
    error,
    pending,
    supportsPasskey,
    /** The grant still inside its lifetime, or "", without prompting. */
    peek: cachedGrant,
    request,
    invalidate,
    submitTotp,
    submitPasskey,
    cancel,
    /** Whoever asked no longer wants the answer: only this dialog closes, and no other order ends. */
    abandon: close,
  };
}
