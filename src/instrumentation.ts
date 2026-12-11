export async function register(){
  if(process.env.NEXT_RUNTIME==="nodejs"){
    const {startStudioSweeper}=await import("./instrumentation-node");
    startStudioSweeper();
  }
}
