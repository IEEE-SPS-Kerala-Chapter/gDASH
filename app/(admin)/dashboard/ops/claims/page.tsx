import { getMyClaims } from "@/app/actions/finance";
import { MyClaims } from "@/components/finance/my-claims";

export default async function MyClaimsPage() {
  const data = await getMyClaims();
  if (!data.success) return <p className="text-ignite-danger">{data.error}</p>;
  return (
    <>
      <p className="m-0 font-ui text-[15px] leading-[1.55] text-ignite-muted">
        Every rupee spent for gIGNITE is approved and recorded here. Ask before buying, or submit the bill after; finance checks it and pays or
        reimburses you.
      </p>
      <MyClaims data={data} />
    </>
  );
}
