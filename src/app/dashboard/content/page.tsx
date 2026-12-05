import { redirect } from "next/navigation";
import { approvalUrl } from "@/lib/app-surface";
export default async function ContentPage(){
  redirect(approvalUrl());
}
