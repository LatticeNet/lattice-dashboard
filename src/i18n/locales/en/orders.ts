// The second factor in front of an order, the switch that stops orders, and
// the level a machine sets for itself. lib/api/orders is the wire of the same.
export default {
  orders: {
    // The one dialog in front of every order (components/common/OrderStepUp).
    check: {
      title: "Confirm with your second factor",
      description:
        "This makes a machine run something or gives access, so the server asks who is sending it. Nothing is sent before you confirm. The orders you send in the next minutes go out without asking again.",
      submit: "Confirm and send",
      notSent: "Nothing was sent, because the second factor was not confirmed.",
      refusedAgain: "Nothing was sent. The server did not accept the second factor for this order. Try once more.",
      failed: "The code could not be checked.",
      passkeyFailed: "The passkey could not be checked.",
      wait: "Too many wrong codes. The next try is possible in {n} minute, at {time}. A passkey works right away. | Too many wrong codes. The next try is possible in {n} minutes, at {time}. A passkey works right away.",
      waitUnknown: "Too many wrong codes. Try again later. A passkey works right away.",
    },
    noSecondFactor: {
      title: "Your account has no second factor",
      body: "Orders to your machines are sent on your password alone. With an authenticator app or a passkey, the server asks for it before a task, a terminal, an applied plan, a new token or a change to an account.",
      authenticator: "Set up an authenticator app",
      passkey: "Add a passkey",
    },
  },
};
