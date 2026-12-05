import { handleStudioMediaGet,handleStudioMediaPost } from "@/lib/studio-media-handler";
export const GET=(req:Request)=>handleStudioMediaGet(req,"content");
export const POST=(req:Request)=>handleStudioMediaPost(req,"content");
