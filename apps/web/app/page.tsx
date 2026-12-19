import { redirect } from "next/navigation";

import { getServerSession } from "@/features/auth/session";
import { SIGN_IN_PATH } from "@/features/auth/utils";

export default async function Home() {
  const session = await getServerSession();
  redirect(session ? "/projects" : SIGN_IN_PATH);
}
