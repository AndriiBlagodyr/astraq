import Link from "next/link";
import { Card, EmptyState, buttonVariants } from "@astraq/ui";

export default function StrategyNotFound() {
  return (
    <main className="grid gap-5">
      <Card className="p-7">
        <EmptyState
          title="No such strategy"
          description="It was deleted, the link is mistyped, or it belongs to another account."
          action={
            <Link href="/strategies" className={buttonVariants()}>
              Your strategies
            </Link>
          }
        />
      </Card>
    </main>
  );
}
