import { cookies } from "next/headers";
import { SESSION_COOKIE, userFromSession } from "@/lib/auth";
import { publicUser } from "@/lib/http";
import { AuthScreen } from "@/components/auth-screen";
import { GenieApp } from "@/components/genie-app";

export default async function Home() {
  const user = await userFromSession((await cookies()).get(SESSION_COOKIE)?.value);
  return user ? <GenieApp initialUser={publicUser(user)} /> : <AuthScreen />;
}
