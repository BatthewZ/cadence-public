import { Navigate } from "react-router-dom";

import { Center } from "@/web/components/layout/Center";
import { Spinner } from "@/web/components/ui/Spinner";
import { useGuestSession } from "@/web/lib/auth/use-guest-session";

export function GuestGuard({ children }: { children: React.ReactNode }) {
  const { session, showInitialLoader } = useGuestSession();

  if (showInitialLoader) {
    return (
      <Center className="min-h-screen">
        <Spinner size="lg" />
      </Center>
    );
  }

  if (session) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}
