import { Loader2 } from "lucide-react";

export function GateLoading() {
  return (
    <div className="grid min-h-screen place-items-center bg-[#F5F7F6]" role="status" aria-live="polite">
      <div className="flex items-center gap-2 text-sm font-semibold text-gray-600">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        Checking your sign-in…
      </div>
    </div>
  );
}
