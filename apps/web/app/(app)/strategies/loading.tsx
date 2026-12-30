import { Card, Skeleton } from "@astraq/ui";

export default function StrategiesLoading() {
  return (
    <main
      className="grid gap-5"
      aria-busy="true"
      aria-label="Loading strategies"
    >
      <Card className="grid gap-3 p-7">
        <Skeleton className="h-9 w-56" />
        <Skeleton className="h-4 w-full max-w-md" />
      </Card>
      <Card className="grid gap-3 p-7">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-7 w-full" />
        ))}
      </Card>
    </main>
  );
}
