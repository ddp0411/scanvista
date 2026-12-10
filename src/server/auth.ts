import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { db } from "@/db/client";
import { account, session, user, verification } from "@/db/schema";
import { enqueueEmail } from "./email/outbox";
import { resetPasswordEmail } from "./email/templates";

const appUrl = process.env.APP_URL ?? "http://localhost:3000";
const isHttps = appUrl.startsWith("https://");

export const auth = betterAuth({
  appName: "ScanVista",
  secret: process.env.BETTER_AUTH_SECRET,
  // The plant laptop is reached by IP or hostname on the LAN, so accept the
  // host the browser used; links in emails fall back to APP_URL.
  baseURL: isHttps
    ? appUrl
    : { allowedHosts: ["*"], fallback: appUrl, protocol: "http" },
  trustedOrigins: async (request) => {
    const origins: string[] = [appUrl];
    const host = request?.headers.get("host");
    if (host && !isHttps) origins.push(`http://${host}`);
    return origins;
  },
  database: drizzleAdapter(db, { provider: "pg", schema: { user, session, account, verification } }),
  emailAndPassword: {
    enabled: true,
    disableSignUp: true, // users are created by an admin
    minPasswordLength: 8,
    maxPasswordLength: 128,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user: u, url }) => {
      const mail = resetPasswordEmail(u.name, url);
      await enqueueEmail({ to: u.email, subject: mail.subject, html: mail.html });
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 14,
    updateAge: 60 * 60 * 24,
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 200,
    customRules: {
      "/sign-in/email": { window: 60, max: 10 },
      "/request-password-reset": { window: 300, max: 5 },
    },
  },
  advanced: {
    useSecureCookies: isHttps,
    trustedProxyHeaders: isHttps,
  },
  plugins: [nextCookies()],
});

export type Session = typeof auth.$Infer.Session;
