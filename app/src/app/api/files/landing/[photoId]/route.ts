import { handleLandingPhotoRequest } from "@/server/router";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ photoId: string }> };

/** A photo of the landing (#435): a published one to anyone, a draft one to its owner only. */
export async function GET(request: Request, { params }: Context) {
  const { photoId } = await params;
  return handleLandingPhotoRequest(request, photoId);
}
