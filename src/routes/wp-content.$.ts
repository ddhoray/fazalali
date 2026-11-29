import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import pdfAsset from "@/assets/EducationforLiberty.pdf.asset.json";
import { assetUrl } from "@/lib/asset-url";

/**
 * Files that the old WordPress site served from /wp-content/uploads/ and that
 * are still linked from article bodies or elsewhere on the web, mapped to
 * where each file is hosted now.
 */
const MOVED: Record<string, string> = {
  "uploads/2026/02/EducationforLiberty.pdf": assetUrl(pdfAsset),
  // Original upload was not kept; the publisher's official copy of the same report.
  "uploads/2019/11/Global-Peace-Index-2019.pdf":
    "https://www.visionofhumanity.org/wp-content/uploads/2020/10/GPI-2019web.pdf",
};

export const Route = createFileRoute("/wp-content/$")({
  server: {
    handlers: {
      GET: ({ params }) => {
        const target = MOVED[params._splat ?? ""];
        if (!target) return new Response("Not found", { status: 404 });
        return new Response(null, {
          status: 301,
          headers: { location: target, "cache-control": "public, max-age=86400" },
        });
      },
    },
  },
});
