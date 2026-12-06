import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { canManageCustomers } from "@/lib/permissions";
import { studioEnabledFor } from "@/lib/studio-flags";
import { BrandStudioClient } from "@/components/dashboard/studio/BrandStudioClient";
export default async function BrandKitPage() {
  const user=await getSessionUser();
  if(!user||!studioEnabledFor(user.role))redirect("/review");
  return <BrandStudioClient canCreateCustomer={canManageCustomers(user.role)}/>;
}
