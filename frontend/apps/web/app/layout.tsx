import type { ReactNode } from "react";
import "./globals.css";
import { TooltipProvider } from "@orbit/simulation-ui";

export const metadata = { title: "Factory Simulation" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="m-0">
        <TooltipProvider>{children}</TooltipProvider>
      </body>
    </html>
  );
}
