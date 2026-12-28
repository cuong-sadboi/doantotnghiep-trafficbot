import type { Metadata } from "next";
import { Workspace } from "@/components/Workspace";
import "@/app/globals.css";
import { AntdRegistry } from "@ant-design/nextjs-registry";
import { LanguageProvider } from "@/context/LanguageContext";
import ThemeInitializer from "@/components/ThemeInitializer";

export const metadata: Metadata = {
  title: "Log Curator · Traffic & Bot Analytics",
  description: "Explore Nginx traffic, review suspicious requests and inspect bot predictions.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="vi"
      className="h-full antialiased"
      suppressHydrationWarning
    >
      <head>
        <ThemeInitializer />
      </head>
      <body className="min-h-full flex flex-col" suppressHydrationWarning={true}>
        <LanguageProvider>
          <AntdRegistry><Workspace>{children}</Workspace></AntdRegistry>
        </LanguageProvider>
      </body>
    </html>
  );
}
