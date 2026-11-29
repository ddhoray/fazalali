import { createStart, createMiddleware } from "@tanstack/react-start";

import { renderErrorPage } from "./lib/error-page";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";

const errorMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

/**
 * www.fazalali.com is the public address; the old omeros.hyperrevamp.com
 * host permanently redirects page loads there so search engines and shared
 * links consolidate on one domain. Admin pages and server-function calls are
 * left alone so the CMS keeps working wherever staff are signed in.
 */
const CANONICAL_ORIGIN = "https://www.fazalali.com";
const RETIRED_HOSTS = new Set(["omeros.hyperrevamp.com"]);

const canonicalHostMiddleware = createMiddleware().server(async ({ request, next }) => {
  const url = new URL(request.url);
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host)
    .split(",")[0]
    .trim()
    .toLowerCase();
  const isPageLoad = request.method === "GET" || request.method === "HEAD";
  const isCmsTraffic = url.pathname.startsWith("/admin") || url.pathname.startsWith("/_serverFn");
  if (RETIRED_HOSTS.has(host) && isPageLoad && !isCmsTraffic) {
    return new Response(null, {
      status: 301,
      headers: { location: CANONICAL_ORIGIN + url.pathname + url.search },
    });
  }
  return next();
});

export const startInstance = createStart(() => ({
  functionMiddleware: [attachSupabaseAuth],
  requestMiddleware: [canonicalHostMiddleware, errorMiddleware],
}));
