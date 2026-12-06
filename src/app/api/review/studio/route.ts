import { handleStudioGet,handleStudioPost } from "@/lib/studio-handler";
export const GET=(req:Request)=>handleStudioGet(req,"content");
export const POST=(req:Request)=>handleStudioPost(req,"content");
