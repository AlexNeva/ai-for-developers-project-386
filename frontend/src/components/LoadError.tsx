import { GENERIC_ERROR_MESSAGE, mapApiError } from "@/api/queries";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function LoadError({
  error,
  onRetry,
  isRetrying,
  className,
}: {
  error?: unknown;
  onRetry: () => void;
  isRetrying: boolean;
  className?: string;
}) {
  const message =
    error === undefined || error === null
      ? GENERIC_ERROR_MESSAGE
      : mapApiError(error).message;

  return (
    <div
      role="alert"
      className={cn("flex flex-col items-center gap-4", className)}
    >
      <p>{message}</p>
      <Button
        type="button"
        variant="outline"
        disabled={isRetrying}
        onClick={onRetry}
      >
        Повторить
      </Button>
    </div>
  );
}
