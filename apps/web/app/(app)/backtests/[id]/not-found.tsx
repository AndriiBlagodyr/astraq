import Link from "next/link";
import { Card, EmptyState, buttonVariants } from "@astraq/ui";

export default function BacktestNotFound() {
  return (
    <main className="grid gap-5">
      <Card className="p-7">
        <EmptyState
          title="No such backtest"
          description="The link may be mistyped, or it belongs to another account."
          action={
            <Link href="/backtests" className={buttonVariants()}>
              Your backtests
            </Link>
          }
        />
      </Card>
    </main>
  );
}
