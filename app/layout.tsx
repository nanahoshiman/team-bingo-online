import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "ななほしのビンゴツール ONLINE",
  description: "大乱闘スマッシュブラザーズ SPECIALのチームビンゴ・全員乱闘をオンラインで楽しめる対戦支援ツールです。",
  openGraph: {
    title: "ななほしのビンゴツール ONLINE",
    description: "チームビンゴ・全員乱闘のオンライン対戦支援ツール。招待URLから簡単に参加できます。",
    siteName: "ななほしのビンゴツール ONLINE",
    locale: "ja_JP",
    type: "website",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ja"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}