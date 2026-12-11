import { sweepStudioJobs } from "@/lib/studio-handler";
export function startStudioSweeper(){
  const timer=setInterval(()=>{void sweepStudioJobs().catch(()=>{});},15000);
  timer.unref?.();
}
