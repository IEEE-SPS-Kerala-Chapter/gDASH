import { redirect } from "next/navigation";

// Moved into the Operations screen.
export default function MovedPage() {
  redirect("/dashboard/ops/check-in-setup");
}
