import type { components } from "@astraq/sdk";
import type { BadgeProps } from "@astraq/ui";
import { exitReasonText } from "./backtest-view";
import { formatPrice } from "./format";
import { closeReasonText, formatSession, orderLine } from "./orders";

// How a strategy trading on paper reads on screen. Pure; the reads are in
// lib/paper-runs.ts.

export type PaperRun = components["schemas"]["PaperRun_Output"];
export type PaperDecision = PaperRun["decisions"][number];

/** What became of the order a decision placed. */
function orderOutcome(order: NonNullable<PaperDecision["order"]>): string {
  if (order.fill) {
    return `filled at ${formatPrice(order.fill.price)} on ${formatSession(order.fill.sessionDate)}`;
  }
  // "Rejected at the fill: not enough cash", in the middle of a sentence.
  const reason = closeReasonText(order);
  return reason
    ? reason.charAt(0).toLowerCase() + reason.slice(1)
    : "waits for the next open";
}

/** A decision as a badge and a line under it. */
export function decisionView(decision: PaperDecision): {
  label: string;
  tone: BadgeProps["tone"];
  detail: string | null;
} {
  const { outcome, reason, detail, order } = decision;
  if (outcome === "hold") {
    return { label: "No signal", tone: "neutral", detail: null };
  }
  if (outcome === "failed") {
    return { label: "Couldn't decide", tone: "negative", detail };
  }
  // The rule that asked: "Entry rule", "Stop-loss".
  const rule = reason ? exitReasonText[reason] : "Signal";
  if (outcome === "ordered" && order) {
    const lost = order.status === "rejected" || order.status === "cancelled";
    return {
      label: rule,
      tone: lost ? "negative" : order.fill ? "positive" : "brand",
      detail: `${orderLine(order)}, ${orderOutcome(order)}`,
    };
  }
  return {
    label: outcome === "missed" ? `${rule}, missed` : `${rule}, refused`,
    tone: "negative",
    detail,
  };
}
