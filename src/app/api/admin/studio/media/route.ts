import { handleStudioMediaGet,handleStudioMediaPost } from "@/lib/studio-media-handler";
export const GET=(req:Request)=>handleStudioMediaGet(req,"brand");
export const POST=(req:Request)=>handleStudioMediaPost(req,"brand");
