import { buildUnsplashDisplaySrcSet, buildUnsplashDisplayUrl } from "@/shared/lib/unsplash-display";
import type { StoredUnsplashCoverPayload } from "@/shared/schemas/unsplash";
import type { Project } from "@/web/contexts/ProjectContext";
import { useCoverChange } from "@/web/hooks/use-cover-change";
import { uploadedCover } from "@/web/lib/writes/covers";

export interface CoverAttribution {
  name: string;
  username: string;
  profileUrl: string;
  photoUrl: string;
}

export interface CoverDisplay {
  coverUrl: string | null;
  coverSrcSet: string | null;
  coverAttribution: CoverAttribution | null;
  coverUploading: boolean;
}

export function resolveCoverDisplay(
  coverImageKey: string | null | undefined,
  coverUnsplash: StoredUnsplashCoverPayload | null | undefined
): CoverDisplay {
  if (coverUnsplash) {
    const { name, username, profileUrl } = coverUnsplash.user;
    return {
      coverUrl: buildUnsplashDisplayUrl(coverUnsplash, "cover"),
      coverSrcSet: buildUnsplashDisplaySrcSet(coverUnsplash),
      coverAttribution: { name, username, profileUrl, photoUrl: coverUnsplash.photoUrl },
      coverUploading: false,
    };
  }
  const uploaded = uploadedCover(coverImageKey);
  const picture = { coverSrcSet: null, coverAttribution: null };
  switch (uploaded.kind) {
    case "uploading":
      return { ...picture, coverUrl: uploaded.previewUrl, coverUploading: true };
    case "stored":
      return { ...picture, coverUrl: `/api/uploads/${uploaded.key}`, coverUploading: false };
    case "none":
      return { ...picture, coverUrl: null, coverUploading: false };
  }
}

export function useProjectCover(project: Project) {
  return {
    ...resolveCoverDisplay(project.coverImageKey, project.coverUnsplash),
    ...useCoverChange({ project }),
  };
}
