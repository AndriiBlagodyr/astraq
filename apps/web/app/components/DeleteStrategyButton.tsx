"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogTrigger,
  Button,
  useToastManager,
} from "@astraq/ui";
import { deleteStrategy } from "@/app/(app)/strategies/actions";

/**
 * Deletes a strategy after asking. Not an undo toast like a watchlist's:
 * a strategy put back would be a new one, and its runs wouldn't be its own.
 */
export function DeleteStrategyButton({
  id,
  name,
}: {
  id: string;
  name: string;
}) {
  const router = useRouter();
  const toast = useToastManager();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  function remove() {
    startTransition(async () => {
      const result = await deleteStrategy(id);
      if (!result.ok) {
        toast.add({ title: result.error, type: "danger", priority: "high" });
        return;
      }
      setOpen(false);
      toast.add({ title: `Deleted ${name}`, type: "success" });
      // Replaced, so Back doesn't return to a page that is gone.
      router.replace("/strategies");
    });
  }

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger render={<Button variant="ghost" />}>
        <Trash2 aria-hidden="true" />
        Delete
      </AlertDialogTrigger>
      <AlertDialogContent
        title={`Delete ${name}?`}
        description="This can't be undone. Its backtests stay, each with the rules it ran."
      >
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="secondary" />}>
            Keep it
          </AlertDialogClose>
          <Button variant="danger" loading={pending} onClick={remove}>
            Delete
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
