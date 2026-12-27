import type { Metadata } from "next";
import { Anek_Latin } from "next/font/google";
import "./globals.css";

const anek = Anek_Latin({ variable: "--font-anek", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Genie by Twiggy",
  description: "Order food by chatting, with your diet and allergies checked on every dish.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={anek.variable}>
      <body>{children}</body>
    </html>
  );
}
