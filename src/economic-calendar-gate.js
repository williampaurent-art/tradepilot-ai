/**
 * Fail-closed gate for optional economic-calendar protection.
 *
 * The gate is opt-in at the Worker environment level so existing deployments
 * retain their current behavior until the calendar provider is configured.
 * When enabled, missing, stale, unavailable, or active-event context blocks
 * confirmed alerts. It never places orders.
 */
export function evaluateEconomicCalendarGate(context, required = false) {
  if (!required) {
    return { required: false, blocked: false, status: "ADVISORY_ONLY", reason: null };
  }

  if (context?.blackout === true) {
    return {
      required: true,
      blocked: true,
      status: "ECONOMIC_BLACKOUT",
      providerStatus: context.status || "BLACKOUT",
      reason: "Fenêtre d'annonce économique active : alerte suspendue."
    };
  }

  if (!context || context.safeToTrade !== true) {
    const status = typeof context?.status === "string" ? context.status : "UNAVAILABLE";
    return {
      required: true,
      blocked: true,
      status: "CALENDAR_NOT_VERIFIED",
      providerStatus: status,
      reason: "Calendrier économique obligatoire indisponible ou non vérifié."
    };
  }

  return {
    required: true,
    blocked: false,
    status: "CLEAR",
    providerStatus: context.status || "OK",
    reason: null
  };
}
