import type { Metadata } from "next";
import { FloatingContactBar } from "@/components/modules/FloatingContactBar";
import { Navbar } from "@/components/modules/Navbar";
import { ProfileDeck } from "@/components/profile/ProfileDeck";
import { siteConfig } from "@/data/site-config";

export const metadata: Metadata = {
  title: "Hồ sơ năng lực (Profile)",
  description:
    "Hồ sơ năng lực đối tác Phúc Khánh Digital: Giải pháp quản lý Fanpage & chạy quảng cáo Facebook trọn gói cho cửa hàng, doanh nghiệp nhỏ.",
  alternates: {
    canonical: "/profile",
  },
  openGraph: {
    type: "website",
    locale: "vi_VN",
    url: `${siteConfig.url}/profile`,
    siteName: siteConfig.name,
    title: `Hồ sơ năng lực (Profile) | ${siteConfig.name}`,
    description:
      "Hồ sơ năng lực đối tác Phúc Khánh Digital: Giải pháp quản lý Fanpage & chạy quảng cáo Facebook trọn gói cho cửa hàng, doanh nghiệp nhỏ.",
    images: ["/brand/og-thumbnail.jpg"],
  },
};

export default function ProfilePage() {
  return (
    <>
      <div aria-hidden className="pk-gold-ambient pointer-events-none fixed inset-0 z-0" />
      <Navbar />
      <main id="main" className="relative z-10">
        <ProfileDeck />
      </main>
      <FloatingContactBar />
    </>
  );
}
