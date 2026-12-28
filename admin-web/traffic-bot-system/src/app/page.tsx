'use client';

import Link from "next/link";
import { ArrowRightOutlined, GithubOutlined } from "@ant-design/icons";
import { useLanguage } from "@/context/LanguageContext";

export default function Home() {
  const vi = useLanguage().language === "vi";
  return (
    <main className="mx-auto max-w-7xl px-6 py-16 md:py-28">
      <section className="grid items-center gap-14 lg:grid-cols-2">
        <div>
          <p className="mb-6 font-mono text-xs font-semibold uppercase tracking-[.18em] text-primary">Log Curator / Nginx</p>
          <h1 className="text-5xl font-bold leading-[1.05] tracking-tight sm:text-6xl">
            {vi ? "Nhận diện bot" : "Spot bot traffic"}<br />
            <span className="text-primary">{vi ? "qua log truy cập" : "in access logs"}</span>
          </h1>
          <p className="mt-6 max-w-lg text-lg leading-relaxed text-on-surface-variant">
            {vi ? "Xem mã HTTP, lần theo các IP bất thường và kiểm tra dự đoán của mô hình Random Forest trên log Nginx."
              : "Review HTTP status codes, investigate suspicious IPs and inspect Random Forest predictions from Nginx logs."}
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4 text-sm font-semibold">
            <Link className="inline-flex items-center gap-3 rounded-xl bg-primary px-6 py-4 text-on-primary hover:brightness-110" href="/demo">
              {vi ? "Xem dữ liệu mẫu" : "Explore sample traffic"} <ArrowRightOutlined />
            </Link>
            <Link href="/analytics" className="rounded-xl border border-outline-variant px-6 py-4 hover:border-primary">
              {vi ? "Phân tích log" : "Analyze logs"}
            </Link>
          </div>
        </div>
        <div className="overflow-hidden rounded-2xl border border-outline-variant/60 bg-surface-container-low shadow-2xl">
          <div className="flex items-center justify-between border-b border-outline-variant/40 px-5 py-4 font-mono text-xs">
            <span>access.log</span><span className="text-primary">{vi ? "Ví dụ minh họa" : "Illustrative example"}</span>
          </div>
          <div className="space-y-5 px-5 py-6 font-mono text-xs leading-relaxed sm:text-sm">
            {["/offers","/offers?page=2","/offers?page=3","/offers?page=4","/offers?page=5"].map((path, i) =>
              <div key={path} className="flex gap-3">
                <time className="text-on-surface-variant">09:15:0{i}</time>
                <span className="hidden text-primary sm:inline">192.0.2.14</span>
                <span className="flex-1">GET {path}</span>
                <span className="text-primary">200</span>
              </div>
            )}
          </div>
          <p className="border-t border-outline-variant/40 bg-surface-container px-5 py-4 text-sm">
            {vi ? "5 yêu cầu từ cùng một IP trong 4 giây. Bạn sẽ kiểm tra gì tiếp theo?" : "5 requests from one IP in 4 seconds. What would you check next?"}
          </p>
        </div>
      </section>
      <footer className="mt-20 flex flex-wrap justify-between gap-4 border-t border-outline-variant/40 pt-6 text-sm text-on-surface-variant">
        <span>Next.js · NestJS · MySQL · Flask · scikit-learn</span>
        <a className="inline-flex items-center gap-2 hover:text-primary" href="https://github.com/cuong-sadboi/doantotnghiep-trafficbot">
          <GithubOutlined /> {vi ? "Mã nguồn" : "Source code"}
        </a>
      </footer>
    </main>
  );
}
