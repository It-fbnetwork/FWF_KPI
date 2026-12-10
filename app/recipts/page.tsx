"use client"

import Image from "next/image"

import LeaveRequestsWorkspace from "@/components/recipts/leave-requests-workspace"

export default function ReceiptsPage() {
  return (
    <main className="min-h-full bg-[radial-gradient(circle_at_top_left,_rgba(255,240,218,0.9),_transparent_42%),linear-gradient(180deg,#fffaf3_0%,#ffffff_48%,#fff7ef_100%)] dark:bg-[radial-gradient(circle_at_top_left,_rgba(56,34,23,0.55),_transparent_40%),linear-gradient(180deg,#1a1412_0%,#151110_100%)]">
      <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
        <header className="overflow-hidden rounded-3xl border border-orange-200/70 bg-gradient-to-br from-[#fff0da] via-[#fff6e8] to-[#fff9ef] p-5 shadow-sm sm:p-7 dark:border-orange-400/25 dark:from-[#382217] dark:via-[#2b1c17] dark:to-[#251b18]">
          <div className="flex flex-wrap items-center gap-4">
            <div className="hidden shrink-0 rounded-2xl bg-white/80 p-2 ring-1 ring-orange-200/60 sm:block dark:bg-orange-400/10 dark:ring-orange-400/20">
              <Image src="/icon-192.png" alt="Face Wash Fox" width={64} height={64} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#ad3e15] dark:text-orange-300">
                Face Wash Fox
              </p>
              <h1 className="mt-1 text-3xl font-bold tracking-tight text-[#472317] dark:text-orange-50">
                Biên nhận
              </h1>
              <p className="mt-1 max-w-2xl text-sm text-[#684336] dark:text-orange-100/80">
                Quản lý đơn xin nghỉ của cửa hàng: gửi đơn, duyệt nhanh và xuất báo cáo theo tuần, tháng hoặc khoảng ngày.
              </p>
            </div>
          </div>
        </header>

        <LeaveRequestsWorkspace />
      </div>
    </main>
  )
}
