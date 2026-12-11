import { Suspense } from "react";
import type { Metadata } from "next";
import { AuctionsClient } from "./AuctionsClient";

// Every filtered version of this page points search engines at the one main page (filter combinations
// would otherwise make thousands of near-identical pages); the landing pages cover popular searches.
export const metadata: Metadata = {
  title: "Search", description: "Search cars, trucks, motorbikes, boats, caravans, parts and more for sale by their owners all over Australia. Bid, Buy Now or make an offer. No buyer fees.",
  alternates: { canonical: "/auctions" },
};

// Static page: the results load from the edge-cached search API.
export default function Auctions() {
  // The heading is in the first HTML (search engines and slow phones see it before the results load).
  return <Suspense fallback={<div className="wrap" style={{ minHeight: "60vh", paddingTop: 40 }}><h1 className="d3">Search</h1></div>}><AuctionsClient /></Suspense>;
}
