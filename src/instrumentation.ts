export async function register(){
  if(process.env.NEXT_RUNTIME!=="nodejs")return;
  const {sweepStudioJobs}=await import("@/lib/studio-handler");
  setInterval(()=>{void sweepStudioJobs().catch(()=>{});},15000).unref?.();
}
