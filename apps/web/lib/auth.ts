import { db } from "@repo/database";
import {
  accountsTable as accounts,
  invitations,
  members,
  organizations,
  sessionsTable as sessions,
  usersTable as users,
  verificationsTable as verifications,
} from "@repo/database/schema";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { organization } from "better-auth/plugins";

const isDev = process.env["NODE_ENV"] === "development";
if (isDev) {
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
}
const appUrl = isDev
  ? "http://localhost:3000"
  : (process.env.BETTER_AUTH_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000");

const authSchema = {
  user: users,
  session: sessions,
  account: accounts,
  verification: verifications,
  organization: organizations,
  member: members,
  invitation: invitations,
};

export const auth = betterAuth({
  appName: "VelocityAI",
  baseURL: appUrl,
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins: [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "https://my-ai-code-reviewer.onrender.com",
    process.env.BETTER_AUTH_URL,
    process.env.NEXT_PUBLIC_APP_URL,
  ].filter(Boolean) as string[],
  emailAndPassword: {
    enabled: true,
    autoSignIn: true,
  },
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: authSchema,
  }),
  socialProviders: {
    github: {
      clientId: process.env.GITHUB_CLIENT_ID ?? "",
      clientSecret: process.env.GITHUB_CLIENT_SECRET ?? "",
      mapProfileToUser: (profile) => ({
        email: profile.email ?? `${profile.id}@users.noreply.github.com`,
        name: profile.name ?? profile.login,
        image: profile.avatar_url,
      }),
    },
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
    },
  },
  account: {
    accountLinking: {
      enabled: true,
      trustedProviders: ["github", "google"],
      // Local email/password sign-ups are never email-verified (there is no
      // verification flow), so without this the gate blocks linking when a user
      // who signed up with email/password later signs in with GitHub/Google on
      // the same email. We trust the IdP's verified email instead.
      requireLocalEmailVerified: false,
    },
  },
  plugins: [
    organization(),
    nextCookies(),
  ],
});
