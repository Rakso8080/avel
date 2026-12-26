import type { Metadata } from "next";
import { EnvironmentStudio } from "@/components/environment/EnvironmentStudio";

export const metadata: Metadata = {
  title: "Environment Studio — Avel Trading Pannel",
  description: "Customize the Avel environment: backgrounds, Liquid Glass materials, interface appearance and saved workspace presets.",
};

export default function AppearancePage() {
  return <EnvironmentStudio />;
}
