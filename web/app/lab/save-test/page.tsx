// Device test for "Save to phone" (task 1.6l). A hidden page with no real data: it makes test JPEGs in the
// browser, opens the share sheet with them and shows what happened, so the owner can try it once on an iPhone
// and an Android and send a screenshot. The results set the batch size for the real feature. Remove after 1.6l.
import type { Metadata } from "next";
import { SaveTest } from "./save-test";

export const metadata: Metadata = { title: "Save test", robots: { index: false, follow: false } };

export default function SaveTestPage() {
  return <SaveTest />;
}
