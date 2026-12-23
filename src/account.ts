// Who can sign in. This starter has one account, set by SIGN_IN_EMAIL and
// SIGN_IN_PASSWORD. To use your own users, replace the body of `signIn` with a
// lookup in your user table that checks a password hash, or send people to
// your existing sign-in page from `authorize` in oauth.ts.
import { createHash, timingSafeEqual } from "node:crypto";
import type { Config } from "./config.ts";

// Returns a stable user id, or null when the details are wrong.
export type SignIn = (email: string, password: string) => Promise<string | null>;

// Comparing digests takes the same time however much of the text matches.
const digest = (text: string) => createHash("sha256").update(text).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

export const oneAccount =
  ({ account }: Config): SignIn =>
  async (email, password) => {
    const emailOk = same(email.trim().toLowerCase(), account.email);
    const passwordOk = same(password, account.password);
    return emailOk && passwordOk ? "owner" : null;
  };
