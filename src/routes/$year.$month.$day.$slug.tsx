import { createFileRoute, notFound, redirect } from "@tanstack/react-router";

/**
 * fazalali.com used to be WordPress with /YYYY/MM/DD/slug/ permalinks. Those
 * URLs live on in search results, social shares and older article bodies, and
 * every imported post kept its slug, so send them to /writing/<slug>.
 */
export const Route = createFileRoute("/$year/$month/$day/$slug")({
  beforeLoad: ({ params }) => {
    const { year, month, day, slug } = params;
    if (!/^\d{4}$/.test(year) || !/^\d{1,2}$/.test(month) || !/^\d{1,2}$/.test(day)) {
      throw notFound();
    }
    throw redirect({ to: "/writing/$slug", params: { slug }, statusCode: 301 });
  },
});
