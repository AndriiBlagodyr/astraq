"use client";

import { useState, useTransition } from "react";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogTrigger,
  Button,
  useToastManager,
} from "@astraq/ui";
import { stopPaperRun } from "@/app/(app)/strategies/actions";

/** Stops a strategy trading, after saying what stays behind. */
export function StopPaperRunButton({
  id,
  strategyName,
  ticker,
}: {
  id: string;
  strategyName: string;
  ticker: string;
}) {
  const toast = useToastManager();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  function stop() {
    startTransition(async () => {
      const result = await stopPaperRun(id);
      if (!result.ok) {
        toast.add({ title: result.error, type: "danger", priority: "high" });
        return;
      }
      setOpen(false);
      toast.add({
        title: `${strategyName} stopped trading ${ticker}`,
        type: "success",
      });
    });
  }

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger
        render={
          <Button
            variant="secondary"
            size="sm"
            aria-label={`Stop ${strategyName} trading ${ticker}`}
          />
        }
      >
        Stop
      </AlertDialogTrigger>
      <AlertDialogContent
        title={`Stop trading ${ticker}?`}
        description="It makes no more decisions. Shares it holds stay in the portfolio for you to sell, and an order already waiting still fills unless you cancel it."
      >
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="secondary" />}>
            Keep trading
          </AlertDialogClose>
          <Button variant="danger" loading={pending} onClick={stop}>
            Stop
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
