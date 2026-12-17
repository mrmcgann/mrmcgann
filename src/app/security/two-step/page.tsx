import type { Metadata } from "next";
import { Suspense } from "react";
import { TwoStep } from "./TwoStep";
import { TWO_STEP_PAGE } from "@/lib/staffWords";
export const metadata: Metadata = { title: TWO_STEP_PAGE.title, robots: { index: false } };
export const dynamic = "force-dynamic";
export default function Page() { return <Suspense><TwoStep /></Suspense>; }
