import type { Metadata } from "next";
import { JOIN_DESCRIPTION } from "@/lib/memberWords";
import { Suspense } from "react";
import { JoinWizard } from "./JoinWizard";

export const metadata: Metadata = { title: "Join free", description: JOIN_DESCRIPTION, alternates: { canonical: "/join" } };

export default function JoinPage() {
  return <Suspense><JoinWizard /></Suspense>;
}
