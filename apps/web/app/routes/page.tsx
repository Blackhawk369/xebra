import { DocPage, docMetadata } from "../../components/content/doc-page";
import { getDocs } from "../../lib/seo/live";
import { ENDPOINT_NAMES } from "../../lib/seo/routes";
import { RoutesFilter } from "./routes-filter";

// Read again hourly: the routes and fees it states follow the contracts.
export const revalidate = 3600;

export function generateMetadata() {
  return docMetadata("/routes");
}

export default async function Page() {
  const docs = await getDocs();
  const routes = docs.flatMap(({ route }) =>
    route
      ? [
          {
            slug: route.slug,
            from: route.from,
            fromName: ENDPOINT_NAMES[route.from],
            to: route.to,
            toName: ENDPOINT_NAMES[route.to],
          },
        ]
      : [],
  );
  return (
    <>
      <RoutesFilter routes={routes} />
      <DocPage path="/routes" navCurrent="/routes" />
    </>
  );
}
