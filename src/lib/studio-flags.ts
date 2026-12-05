import type { UserRole } from "../db/types.ts";

export function studioEnabledFor(role?:UserRole):boolean {
  if(process.env.DASHBOARD_STUDIO_ENABLED!=="1")return false;
  if(!role)return true;
  const roles=(process.env.DASHBOARD_STUDIO_ROLES||"ADMIN").split(",").map((s)=>s.trim());
  return role!=="CUSTOMER" && roles.includes(role);
}
