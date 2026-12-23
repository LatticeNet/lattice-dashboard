import { defineStore } from "pinia";
import { ref, computed } from "vue";
import { api, ApiError, dropOrderGrant, serverBoundsOrders, setCsrfToken, type Principal } from "@/lib/api";
import { clearGetCache } from "@/lib/api/client";
import { allowsRuntimeScope, allowsScopeGrant } from "@/lib/scopes";
import { startAuthentication } from "@/lib/webauthn";
import { setRecentErrorsOwner } from "@/lib/toast";
import { setViewMemoryOwner } from "@/router/viewMemory";

/**
 * Session/auth state. The cookie is owned by the browser; we only track the
 * principal + CSRF token (mirrored into the api client for unsafe requests)
 * and the scope set used for permission-derived navigation.
 */
export const useAuthStore = defineStore("auth", () => {
  const principal = ref<Principal | undefined>(undefined);
  const ready = ref(false); // bootstrap (GET /api/me) has resolved at least once
  const pendingTotpChallenge = ref<string | undefined>(undefined);
  /** A sign-out is in flight: 401s from reads it overtakes are not an expired session. */
  const signingOut = ref(false);

  const isAuthenticated = computed(() => !!principal.value);
  const scopes = computed(() => principal.value?.scopes ?? []);
  const serverAllowlist = computed(() => principal.value?.server_allowlist ?? []);

  function applyPrincipal(p: Principal | undefined) {
    // A second factor check covers the orders of the session that made it, on a
    // server that asks for one: after a rollback its field would be refused.
    if (p?.actor_id !== principal.value?.actor_id || (serverBoundsOrders(principal.value) && !serverBoundsOrders(p))) dropOrderGrant();
    principal.value = p;
    setCsrfToken(p?.csrf_token);
    // Sign-out, expiry and a different operator signing in all start the
    // header's recent errors and the remembered page views empty; a refresh
    // of the same principal keeps them.
    setRecentErrorsOwner(p?.actor_id);
    setViewMemoryOwner(p?.actor_id);
  }

  /** Runtime scope check, including the server's migration compatibility. */
  function can(required: string): boolean {
    return allowsRuntimeScope(scopes.value, required);
  }

  /** Directed assignment check aligned with server scope-migration rules. */
  function canGrant(candidate: string): boolean {
    return allowsScopeGrant(scopes.value, candidate);
  }

  function canAny(required: string[]): boolean {
    return required.length === 0 || required.some(can);
  }

  function canAll(required: string[]): boolean {
    return required.every(can);
  }

  async function bootstrap(): Promise<void> {
    try {
      const me = await api.auth.me();
      applyPrincipal(me);
    } catch {
      applyPrincipal(undefined);
    } finally {
      ready.value = true;
    }
  }

  /**
   * Read the principal again behind the page. Unlike bootstrap a failure
   * changes nothing: whether the session is gone is sessionGone's to say.
   */
  async function reread(): Promise<void> {
    const before = principal.value?.actor_id;
    if (!before || signingOut.value) return;
    clearGetCache();
    try {
      const me = await api.auth.me();
      // Signed out, or somebody else signed in, while this was on its way.
      if (principal.value?.actor_id === before && !signingOut.value) applyPrincipal(me);
    } catch {
      // The next return or build asks again.
    }
  }

  /** Returns true if logged in; false if a TOTP second factor is required. */
  async function login(username: string, password: string): Promise<boolean> {
    const res = await api.auth.login(username, password);
    if (res.totp_required && res.challenge_id) {
      pendingTotpChallenge.value = res.challenge_id;
      return false;
    }
    await bootstrap();
    return true;
  }

  async function completeTotp(code?: string, recoveryCode?: string): Promise<void> {
    if (!pendingTotpChallenge.value) throw new Error("No pending TOTP challenge");
    await api.auth.loginTotp(pendingTotpChallenge.value, code, recoveryCode);
    pendingTotpChallenge.value = undefined;
    await bootstrap();
  }

  /**
   * Sign in with a passkey (usernameless/discoverable). Runs the WebAuthn
   * assertion ceremony and, on success, establishes the session. A user-verified
   * passkey satisfies both possession and inherence, so no separate second factor
   * is required.
   */
  async function loginWebAuthn(): Promise<void> {
    const begin = await api.auth.webauthnLoginBegin();
    const assertion = await startAuthentication(begin.publicKey);
    await api.auth.webauthnLoginFinish(begin.challenge_id, assertion);
    await bootstrap();
  }

  async function logout(): Promise<void> {
    signingOut.value = true;
    // From the click on: an order that waits must not go out while the sign-out is under way.
    dropOrderGrant();
    try {
      await api.auth.logout();
    } finally {
      applyPrincipal(undefined);
      signingOut.value = false;
    }
  }

  /**
   * Whether the session is gone: one uncached read of /api/me, after some
   * other call answered 401. Refused means gone; an answer means the 401
   * meant something else (a wrong code at step-up, say). Any other failure
   * is thrown, and decides nothing.
   */
  async function sessionGone(): Promise<boolean> {
    try {
      await api.auth.me({ signal: new AbortController().signal });
      return false;
    } catch (error) {
      if (error instanceof ApiError && error.isAuth) return true;
      throw error;
    }
  }

  /** The server no longer knows this session: forget the principal so the guard sends the operator to sign in. */
  function expire(): void {
    applyPrincipal(undefined);
  }

  return {
    principal,
    ready,
    pendingTotpChallenge,
    signingOut,
    isAuthenticated,
    scopes,
    serverAllowlist,
    can,
    canGrant,
    canAny,
    canAll,
    bootstrap,
    reread,
    login,
    completeTotp,
    loginWebAuthn,
    logout,
    sessionGone,
    expire,
  };
});
