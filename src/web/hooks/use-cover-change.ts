import { useQueryClient } from "@tanstack/react-query";

import type { UnsplashCoverPayload } from "@/shared/schemas/unsplash";
import { useOnlineOnly } from "@/web/components/sync/use-online-only";
import { useToast } from "@/web/components/ui/ToastContext";
import { apiErrorMessage } from "@/web/lib/api/client";
import {
  applyUnsplashCover,
  type CoverTarget,
  removeCover,
  uploadCover,
} from "@/web/lib/writes/covers";

export function useCoverChange(target: CoverTarget) {
  const qc = useQueryClient();
  const { online } = useOnlineOnly();
  const { toast } = useToast();

  async function change(send: (target: CoverTarget) => Promise<void>, failed: string) {
    if (!online) {
      toast("Changing the cover needs a connection.", { variant: "error" });
      return;
    }
    try {
      await send(target);
    } catch (error) {
      toast(apiErrorMessage(error, failed), { variant: "error" });
    }
  }

  return {
    handleCoverUpload: (file: File) =>
      change((owner) => uploadCover(qc, owner, file), "Failed to upload cover image"),
    handleCoverApplyUnsplash: (photo: UnsplashCoverPayload) =>
      change((owner) => applyUnsplashCover(qc, owner, photo), "Failed to set Unsplash cover"),
    handleCoverRemove: () =>
      change((owner) => removeCover(qc, owner), "Failed to remove cover image"),
  };
}
