import { handleStudioGet,handleStudioPost } from "@/lib/studio-handler";
export const GET=(req:Request)=>handleStudioGet(req,"brand");
export const POST=(req:Request)=>handleStudioPost(req,"brand");
