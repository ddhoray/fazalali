import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";

import { SiteFooter } from "../components/site/SiteFooter";
import { SmoothScroll } from "../components/site/SmoothScroll";
import { PageTransition } from "../components/site/PageTransition";
import { AutoReveal } from "../components/site/AutoReveal";
import { ContactDrawer } from "../components/site/ContactDrawer";
import { FloatingBottomNav } from "../components/site/FloatingBottomNav";
import { MobileTopBar } from "../components/site/MobileTopBar";
import { SplashScreen } from "../components/site/SplashScreen";
import { ScrollToTop } from "../components/site/ScrollToTop";
import { trackView } from "../lib/cms.functions";
import { cmsPagesQuery } from "../components/site/CmsExtras";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="glass max-w-md rounded-none p-10 text-center">
        <p className="font-display text-7xl">404</p>
        <h2 className="mt-3 font-display text-2xl">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for has drifted out of frame.
        </p>
        <div className="mt-6">
          <Link to="/" className="btn-cta btn-primary">
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="glass max-w-md rounded-none p-10 text-center">
        <h1 className="font-display text-2xl">This page didn't load</h1>
        <p className="mt-2 text-sm text-muted-foreground">Something went wrong on our end.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="btn-cta btn-primary"
          >
            Try again
          </button>
          <a href="/" className="btn-cta btn-on-light">
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

/**
 * The admin "Search engines" field accepts Google's whole
 * <meta name="google-site-verification" content="…"> tag or just the code.
 */
function googleVerificationMeta(pages: unknown): { name: string; content: string }[] {
  const raw = ((pages as Record<string, Record<string, string>> | undefined)?.site?.googleVerification ?? "").trim();
  const code = (raw.match(/content=["']([^"']+)["']/)?.[1] ?? raw).trim();
  return /^[\w-]{10,100}$/.test(code) ? [{ name: "google-site-verification", content: code }] : [];
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: ({ loaderData }) => ({
    meta: [
      { charSet: "utf-8" },
      ...googleVerificationMeta(loaderData),
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Fazal Ali, Writer, Scholar, Omeros AI" },
      {
        name: "description",
        content:
          "Dr. Fazal Ibrahim Ali, writing on critical theory in AI from the West Indies. Books, ideas, art, and the Omeros AI identity.",
      },
      { name: "author", content: "Fazal Ibrahim Ali" },
      {
        name: "keywords",
        content:
          "Fazal Ali, Fazal Ibrahim Ali, Omeros AI, Education for Liberty, critical theory AI, Caribbean philosophy, Trinidad writer, West Indies AI, Cambridge scholar",
      },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { name: "theme-color", content: "#0f1b3d" },
      { property: "og:site_name", content: "Fazal Ali" },
      { property: "og:title", content: "Fazal Ali, Writer, Scholar, Omeros AI" },
      {
        property: "og:description",
        content:
          "Writing on critical theory in AI from the West Indies. The Omeros AI brand identity.",
      },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "en_US" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Fazal Ali, Writer, Scholar, Omeros AI" },
      {
        name: "twitter:description",
        content:
          "Writing on critical theory in AI from the West Indies. The Omeros AI brand identity.",
      },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", type: "image/png", href: "/favicon.png" },
      { rel: "apple-touch-icon", href: "/favicon.png" },
      { rel: "preconnect", href: "https://api.fontshare.com" },
      { rel: "preconnect", href: "https://cdn.fontshare.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://api.fontshare.com/v2/css?f%5B%5D=general-sans@200,300,400,500,600,700&display=swap",
      },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Person",
              "@id": "https://www.fazalali.com/#person",
              name: "Fazal Ibrahim Ali",
              alternateName: "Dr. Fazal Ali",
              jobTitle: "Writer, Scholar, Founder of Omeros AI",
              nationality: "Trinidadian",
              birthPlace: "Trinidad and Tobago",
              alumniOf: { "@type": "CollegeOrUniversity", name: "University of Cambridge" },
              url: "https://www.fazalali.com",
              sameAs: ["https://www.instagram.com/thefazalali/"],
              knowsAbout: [
                "Critical theory in artificial intelligence",
                "Caribbean philosophy",
                "Education",
                "Decolonial thought",
              ],
            },
            {
              "@type": "WebSite",
              "@id": "https://www.fazalali.com/#website",
              url: "https://www.fazalali.com",
              name: "Fazal Ali",
              description: "Writer, scholar, and founder of Omeros AI.",
              publisher: { "@id": "https://www.fazalali.com/#person" },
              inLanguage: "en",
            },
          ],
        }),
      },
    ],
  }),
  shellComponent: RootShell,
  loader: ({ context }) => context.queryClient.ensureQueryData(cmsPagesQuery).catch(() => ({})),
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
        <script
          // No-flash theme init, default LIGHT, only opt-in to dark.
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('theme');document.documentElement.classList.toggle('dark',t==='dark');}catch(e){}})();`,
          }}
        />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isAdmin = pathname.startsWith("/admin");

  useEffect(() => {
    if (!isAdmin) trackView({ data: { path: pathname } }).catch(() => {});
  }, [pathname, isAdmin]);

  if (isAdmin) {
    return (
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    );
  }

  return (
    <QueryClientProvider client={queryClient}>
      <SplashScreen />
      <SmoothScroll />
      <ScrollToTop />
      <AutoReveal />

      <main>
        <PageTransition>
          <Outlet />
        </PageTransition>
      </main>
      <SiteFooter />
      <div aria-hidden className="h-28 sm:h-32" />
      <FloatingBottomNav />
      <MobileTopBar />
      <ContactDrawer />
    </QueryClientProvider>
  );
}
