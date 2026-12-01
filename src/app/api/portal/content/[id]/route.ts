import { updateContentApi } from "@/lib/content-edit-api";

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  return updateContentApi(req, context, "customer");
}
