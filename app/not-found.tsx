import Link from "next/link";
import { NoticePage } from "@/components/NoticePage";

export default function NotFound() {
  return (
    <NoticePage title="There is no page here.">
      <p>The link may be mistyped, or the workspace may have been removed.</p>
      <Link href="/" className="btn-secondary">
        Go to the shelves
      </Link>
    </NoticePage>
  );
}
