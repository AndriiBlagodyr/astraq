import { describe, expect, it } from "vitest";
import { decisionView, type PaperDecision } from "./paper-view";

const order: NonNullable<PaperDecision["order"]> = {
  id: "019a0000-0000-7000-8000-000000000001",
  ticker: "AAPL",
  side: "buy",
  type: "market",
  quantity: "12",
  amount: "3000.00",
  limitPrice: null,
  status: "open",
  closeReason: null,
  placedAt: "2026-12-29T21:35:00.000Z",
  closedAt: null,
  fill: null,
};
const decision = (parts: Partial<PaperDecision>): PaperDecision => ({
  session: "2026-12-29",
  outcome: "ordered",
  reason: "entry",
  detail: null,
  order,
  decidedAt: "2026-12-29T21:35:00.000Z",
  ...parts,
});

describe("decisionView", () => {
  it("follows an order from waiting to filled or lost", () => {
    expect(decisionView(decision({}))).toEqual({
      label: "Entry rule",
      tone: "brand",
      detail: "Buy 12 AAPL, waits for the next open",
    });
    const filled = {
      ...order,
      status: "filled" as const,
      fill: {
        rule: "market_open" as const,
        price: "250.5",
        notional: "3006.00",
        commission: "0.00",
        sessionDate: "2026-12-30",
        filledAt: "2026-12-30T14:30:00.000Z",
      },
    };
    expect(decisionView(decision({ order: filled }))).toMatchObject({
      tone: "positive",
      detail: "Buy 12 AAPL, filled at 250.50 on Dec 30",
    });
    expect(
      decisionView(
        decision({
          order: { ...order, status: "cancelled", closeReason: "split" },
        })
      )
    ).toMatchObject({
      tone: "negative",
      detail: "Buy 12 AAPL, cancelled: the symbol split while it waited",
    });
  });

  it("says why there is no order", () => {
    expect(
      decisionView(decision({ outcome: "hold", reason: null, order: null }))
    ).toEqual({ label: "No signal", tone: "neutral", detail: null });
    expect(
      decisionView(
        decision({
          outcome: "refused",
          reason: "stop_loss",
          order: null,
          detail: "Over the limit",
        })
      )
    ).toEqual({
      label: "Stop-loss, refused",
      tone: "negative",
      detail: "Over the limit",
    });
    expect(
      decisionView(
        decision({
          outcome: "failed",
          reason: null,
          order: null,
          detail: "No bar",
        })
      )
    ).toMatchObject({ label: "Couldn't decide", detail: "No bar" });
  });
});
