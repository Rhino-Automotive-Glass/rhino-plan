// Session refresh and page redirects come from the package: signed-out users
// go to /login, signed-in users leave /login, /signup and /forgot-password,
// and /auth/* and /reset-password stay open for email links.
import { createAuthProxy } from "@rhino-automotive-glass/auth-ui/server";

export const proxy = createAuthProxy({
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL!,
  supabaseKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
});

export const config = {
  // Next.js reads this statically, so it stays in the app.
  // Static images excluded: the AuthLayout background must load signed out.
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico)$).*)",
  ],
};
