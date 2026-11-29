import type { ReactNode } from "react";
import "./globals.css";

export const metadata = { title: "Factory Simulation" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="m-0">{children}</body>
    </html>
  );
}
